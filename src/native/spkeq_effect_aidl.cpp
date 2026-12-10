#include "spkeq_dsp.hpp"
#include "spkeq_params.h"

#include <android/binder_ibinder.h>
#include <android/binder_parcel.h>
#include <android/binder_status.h>
#include <android/log.h>
#include <atomic>
#include <cerrno>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <dlfcn.h>
#include <fcntl.h>
#include <mutex>
#include <sys/mman.h>
#include <sys/resource.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <thread>
#include <unistd.h>
#include <unordered_map>
#include <vector>

#ifndef MFD_CLOEXEC
#define MFD_CLOEXEC 0x0001U
#endif

#define LOG_TAG "SpkEqAidl"
#define ALOGI(...) __android_log_print(ANDROID_LOG_INFO,  LOG_TAG, __VA_ARGS__)
#define ALOGW(...) __android_log_print(ANDROID_LOG_WARN,  LOG_TAG, __VA_ARGS__)
#define ALOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

namespace {

static constexpr const char* kEffectIfaceDesc = "android.hardware.audio.effect.IEffect";
static constexpr const char* kEffectIfaceHash = "54d5a2e1d59066b57e35eb7bcb5ebc72a1259c1c";
static constexpr int32_t kEffectIfaceVersion  = 2;

// Verified against /vendor/lib64/android.hardware.audio.effect-V2-ndk.so on PJZ110
static constexpr transaction_code_t kTxOpen                = 1;
static constexpr transaction_code_t kTxClose               = 2;
static constexpr transaction_code_t kTxGetDescriptor       = 3;
static constexpr transaction_code_t kTxCommand             = 4;
static constexpr transaction_code_t kTxGetState            = 5;
static constexpr transaction_code_t kTxSetParameter        = 6;
static constexpr transaction_code_t kTxGetParameter        = 7;
static constexpr transaction_code_t kTxReopen              = 8;
static constexpr transaction_code_t kTxGetInterfaceVersion = 0x00ffffffu;
static constexpr transaction_code_t kTxGetInterfaceHash    = 0x00fffffeu;

// AIDL Effect V2 State enum
static constexpr int8_t kStateInit       = 0;
static constexpr int8_t kStateIdle       = 1;
static constexpr int8_t kStateProcessing = 2;

// AIDL Effect V2 CommandId enum
static constexpr int8_t kCmdStart = 0;
static constexpr int8_t kCmdStop  = 1;
static constexpr int8_t kCmdReset = 2;

// Verified against /vendor/lib64/soundfx/libloudnessenhanceraidl.so on PJZ110 (AIDL V2)
static constexpr uint32_t kEfStatusNotFull   = 1u << 0;  // 0x0001
static constexpr uint32_t kEfStatusNotEmpty  = 1u << 1;  // 0x0002
static constexpr uint32_t kEfDataMqUpdate    = 1u << 10; // 0x0400
static constexpr uint32_t kEfDataMqNotEmpty  = 1u << 11; // 0x0800
static constexpr uint32_t kEfInternalWake    = 1u << 16; // internal stop/exit wakeup

// Matches aidl::android::media::audio::common::AudioUuid LP64 vendor layout
struct VendorAudioUuid {
    int32_t timeLow;
    int32_t timeMid;
    int32_t timeHiAndVersion;
    int32_t clockSeq;
    uint8_t* nodeBegin;
    uint8_t* nodeEnd;
    uint8_t* nodeCap;
};

// Non-trivially destructible wrappers force AArch64 indirect sret in x8,
// matching vendor std::__1::shared_ptr<IEffect> and ndk::SpAIBinder conventions.
struct VendorSpBinder {
    AIBinder* binder;
};
struct VendorSharedPtr {
    void* ptr = nullptr;
    void* cntrl = nullptr;
    ~VendorSharedPtr() {}
};

// Runtime-resolved vendor symbols (zero DT_NEEDED ABI coupling to vendor libc++ / AIDL libs)
struct VendorApi {
    using FromBinderFn    = VendorSharedPtr (*)(const VendorSpBinder&);
    using ReadDescFn      = binder_status_t (*)(void*, const AParcel*);
    using ReleaseSharedFn = void (*)(void*);
    using MarkVintfFn     = void (*)(AIBinder*);
    using AshmemCreateFn  = int (*)(const char*, size_t);
    using EfCreateFn      = int32_t (*)(std::atomic<uint32_t>*, void**);
    using EfDeleteFn      = int32_t (*)(void**);
    using EfWaitFn        = int32_t (*)(void*, uint32_t, uint32_t*, int64_t, bool);
    using EfWakeFn        = int32_t (*)(void*, uint32_t);

    FromBinderFn    fromBinder    = nullptr;
    ReadDescFn      readDesc      = nullptr;
    ReleaseSharedFn releaseShared = nullptr;
    MarkVintfFn     markVintf     = nullptr;
    AshmemCreateFn  ashmemCreate  = nullptr;
    EfCreateFn      efCreate      = nullptr;
    EfDeleteFn      efDelete      = nullptr;
    EfWaitFn        efWait        = nullptr;
    EfWakeFn        efWake        = nullptr;
    bool            ready         = false;

    static void* openExistingOrLoad(const char* name, int flags) {
        void* h = dlopen(name, RTLD_NOLOAD | flags);
        if (!h) h = dlopen(name, flags);
        return h;
    }

    bool init() {
        static std::once_flag once;
        std::call_once(once, [this]() {
            void* eff = openExistingOrLoad("/vendor/lib64/android.hardware.audio.effect-V2-ndk.so",
                                           RTLD_NOW | RTLD_GLOBAL);
            if (!eff) eff = openExistingOrLoad("android.hardware.audio.effect-V2-ndk.so", RTLD_NOW | RTLD_GLOBAL);
            void* fmq = openExistingOrLoad("/vendor/lib64/libfmq.so", RTLD_NOW);
            if (!fmq) fmq = openExistingOrLoad("libfmq.so", RTLD_NOW);
            void* cutils = openExistingOrLoad("libcutils.so", RTLD_LAZY);
            void* vcpp = openExistingOrLoad("/vendor/lib64/libc++.so", RTLD_LAZY);
            if (!vcpp) vcpp = openExistingOrLoad("libc++.so", RTLD_LAZY);

            if (eff) {
                fromBinder = (FromBinderFn)dlsym(
                    eff, "_ZN4aidl7android8hardware5audio6effect7IEffect10fromBinderERKN3ndk10SpAIBinderE");
                readDesc = (ReadDescFn)dlsym(
                    eff, "_ZN4aidl7android8hardware5audio6effect10Descriptor14readFromParcelEPK7AParcel");
            }
            if (vcpp) {
                releaseShared = (ReleaseSharedFn)dlsym(
                    vcpp, "_ZNSt3__119__shared_weak_count16__release_sharedEv");
            }
            if (fmq) {
                efCreate = (EfCreateFn)dlsym(
                    fmq, "_ZN7android8hardware9EventFlag15createEventFlagEPNSt3__16atomicIjEEPPS1_");
                efDelete = (EfDeleteFn)dlsym(
                    fmq, "_ZN7android8hardware9EventFlag15deleteEventFlagEPPS1_");
                efWait = (EfWaitFn)dlsym(
                    fmq, "_ZN7android8hardware9EventFlag4waitEjPjlb");
                efWake = (EfWakeFn)dlsym(
                    fmq, "_ZN7android8hardware9EventFlag4wakeEj");
            }
            if (cutils) {
                ashmemCreate = (AshmemCreateFn)dlsym(cutils, "ashmem_create_region");
            }
            markVintf = (MarkVintfFn)dlsym(RTLD_DEFAULT, "AIBinder_markVintfStability");
            ready = (fromBinder != nullptr && readDesc != nullptr
                     && efCreate != nullptr && efDelete != nullptr
                     && efWait != nullptr && efWake != nullptr);
            if (!ready) {
                ALOGE("VendorApi init failed: fromB=%p rDesc=%p efC=%p efW=%p",
                      (void*)fromBinder, (void*)readDesc, (void*)efCreate, (void*)efWait);
            }
        });
        return ready;
    }
};

static VendorApi gApi;

static bool matchesImplUuid(const VendorAudioUuid* u) {
    if (!u) return false;
    if ((uint32_t)u->timeLow != spkeq::SPKEQ_IMPL_TIME_LOW) return false;
    if ((uint32_t)u->timeMid != spkeq::SPKEQ_UUID_TIME_MID) return false;
    if ((uint32_t)u->timeHiAndVersion != spkeq::SPKEQ_UUID_TIME_HI) return false;
    if ((uint32_t)u->clockSeq != spkeq::SPKEQ_UUID_CLOCK_SEQ) return false;
    if (!u->nodeBegin || !u->nodeEnd || (u->nodeEnd - u->nodeBegin) != 6) return false;
    return std::memcmp(u->nodeBegin, spkeq::SPKEQ_UUID_NODE, 6) == 0;
}

// ---------- Stable AIDL NDK parcel framing helpers ----------
struct ParcelSpan {
    AParcel* p;
    int32_t startPos;
    explicit ParcelSpan(AParcel* parcel) : p(parcel), startPos(AParcel_getDataPosition(parcel)) {
        AParcel_writeInt32(p, 0);
    }
    void finish() {
        int32_t endPos = AParcel_getDataPosition(p);
        AParcel_setDataPosition(p, startPos);
        AParcel_writeInt32(p, endPos - startPos);
        AParcel_setDataPosition(p, endPos);
    }
};

static void writeAudioUuid(AParcel* p, uint32_t timeLow) {
    ParcelSpan sp(p);
    AParcel_writeInt32(p, (int32_t)timeLow);
    AParcel_writeInt32(p, (int32_t)spkeq::SPKEQ_UUID_TIME_MID);
    AParcel_writeInt32(p, (int32_t)spkeq::SPKEQ_UUID_TIME_HI);
    AParcel_writeInt32(p, (int32_t)spkeq::SPKEQ_UUID_CLOCK_SEQ);
    AParcel_writeByteArray(p, reinterpret_cast<const int8_t*>(spkeq::SPKEQ_UUID_NODE), 6);
    sp.finish();
}

static void writeEmptyVendorExtension(AParcel* p) {
    ParcelSpan sp(p);
    // Non-null field prefix for ParcelableHolder defaultExt inside VendorExtension
    AParcel_writeInt32(p, 1);
    // ndk::AParcelableHolder(STABILITY_VINTF=1), empty payload size 0
    AParcel_writeInt32(p, 1);
    AParcel_writeInt32(p, 0);
    sp.finish();
}

static void writeDescriptor(AParcel* p) {
    ParcelSpan root(p);
    // Descriptor.common (non-null)
    AParcel_writeInt32(p, 1);
    {
        ParcelSpan common(p);
        // Identity id (non-null)
        AParcel_writeInt32(p, 1);
        {
            ParcelSpan id(p);
            AParcel_writeInt32(p, 1);
            writeAudioUuid(p, spkeq::SPKEQ_TYPE_TIME_LOW);
            AParcel_writeInt32(p, 1);
            writeAudioUuid(p, spkeq::SPKEQ_IMPL_TIME_LOW);
            AParcel_writeInt32(p, 0); // proxy = null
            id.finish();
        }
        // Flags flags (non-null): 4 bytes + 7 bools (verified against vendor binary)
        AParcel_writeInt32(p, 1);
        {
            ParcelSpan flags(p);
            AParcel_writeByte(p, 0);     // Type::INSERT
            AParcel_writeByte(p, 2);     // Insert::LAST (chain after OplusAudioX)
            AParcel_writeByte(p, 0);     // Volume::NONE
            AParcel_writeByte(p, 0);     // HardwareAccelerator::NONE
            AParcel_writeBool(p, false); // offloadIndication
            AParcel_writeBool(p, false); // deviceIndication
            AParcel_writeBool(p, false); // audioModeIndication
            AParcel_writeBool(p, false); // audioSourceIndication
            AParcel_writeBool(p, false); // bypass
            AParcel_writeBool(p, false); // noProcessing
            AParcel_writeBool(p, false); // sinkMetadataIndication
            flags.finish();
        }
        AParcel_writeInt32(p, 12); // cpuLoad (0.1 MIPS units)
        AParcel_writeInt32(p, 2);  // memoryUsage (KB approx)
        static const char kName[] = "SpkEq Native IIR";
        static const char kImpl[] = "spk_eq_master";
        AParcel_writeString(p, kName, (int32_t)(sizeof(kName) - 1));
        AParcel_writeString(p, kImpl, (int32_t)(sizeof(kImpl) - 1));
        common.finish();
    }
    // Descriptor.capability (non-null)
    AParcel_writeInt32(p, 1);
    {
        ParcelSpan cap(p);
        // VendorExtension window / extension
        AParcel_writeInt32(p, 1);
        writeEmptyVendorExtension(p);
        // Range range union: tag 0 = vendorExtension (empty vector of VendorExtensionRange)
        AParcel_writeInt32(p, 1);
        AParcel_writeInt32(p, 0);
        AParcel_writeInt32(p, 0); // 0 elements
        cap.finish();
    }
    root.finish();
}

// ---------- Lightweight AOSP FMQ v1 kSynchronizedReadWrite shared-memory ring ----------
struct FmqRing {
    static constexpr size_t kReadPtrOff  = 0;
    static constexpr size_t kWritePtrOff = 8;
    static constexpr size_t kEvFlagOff   = 16;
    static constexpr size_t kDataOff     = 64;

    int fd = -1;
    uint8_t* base = nullptr;
    size_t mapSize = 0;
    size_t quantum = 0;
    size_t capacityBytes = 0;
    void* evFlag = nullptr;

    ~FmqRing() { destroy(); }

    static int allocSharedFd(const char* name, size_t size) {
        int fd = -1;
        if (gApi.ashmemCreate) {
            fd = gApi.ashmemCreate(name, size);
        }
        if (fd < 0) {
            fd = (int)syscall(__NR_memfd_create, name, MFD_CLOEXEC);
            if (fd >= 0 && ftruncate(fd, (off_t)size) != 0) {
                close(fd);
                fd = -1;
            }
        }
        return fd;
    }

    bool create(const char* name, size_t elemSize, size_t elemCount, bool withEvFlag) {
        destroy();
        quantum = elemSize;
        capacityBytes = elemSize * elemCount;
        size_t page = (size_t)sysconf(_SC_PAGESIZE);
        if (page < 4096) page = 4096;
        size_t total = kDataOff + capacityBytes;
        mapSize = (total + page - 1) & ~(page - 1);
        fd = allocSharedFd(name, mapSize);
        if (fd < 0) {
            ALOGE("allocSharedFd(%s, %zu) failed errno=%d", name, mapSize, errno);
            return false;
        }
        void* p = mmap(nullptr, mapSize, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
        if (p == MAP_FAILED) {
            ALOGE("mmap(%s) failed errno=%d", name, errno);
            close(fd);
            fd = -1;
            return false;
        }
        base = static_cast<uint8_t*>(p);
        std::memset(base, 0, kDataOff);
        if (withEvFlag) {
            int32_t rc = gApi.efCreate(evFlagWord(), &evFlag);
            if (rc != 0 || !evFlag) {
                ALOGE("EventFlag::createEventFlag failed rc=%d", rc);
                destroy();
                return false;
            }
        }
        return true;
    }

    void destroy() {
        if (evFlag && gApi.efDelete) {
            gApi.efDelete(&evFlag);
            evFlag = nullptr;
        }
        if (base) {
            munmap(base, mapSize);
            base = nullptr;
        }
        if (fd >= 0) {
            close(fd);
            fd = -1;
        }
        mapSize = 0;
        capacityBytes = 0;
        quantum = 0;
    }

    std::atomic<uint64_t>* readPtr()  { return reinterpret_cast<std::atomic<uint64_t>*>(base + kReadPtrOff); }
    std::atomic<uint64_t>* writePtr() { return reinterpret_cast<std::atomic<uint64_t>*>(base + kWritePtrOff); }
    std::atomic<uint32_t>* evFlagWord() { return reinterpret_cast<std::atomic<uint32_t>*>(base + kEvFlagOff); }
    uint8_t* dataPtr() { return base + kDataOff; }

    size_t availableToRead() {
        uint64_t w = writePtr()->load(std::memory_order_acquire);
        uint64_t r = readPtr()->load(std::memory_order_relaxed);
        if (w < r || (w - r) > capacityBytes) return 0;
        return (size_t)(w - r) / quantum;
    }

    size_t availableToWrite() {
        uint64_t w = writePtr()->load(std::memory_order_relaxed);
        uint64_t r = readPtr()->load(std::memory_order_acquire);
        if (w < r || (w - r) > capacityBytes) return 0;
        return (capacityBytes - (size_t)(w - r)) / quantum;
    }

    void resetPointers() {
        if (!base) return;
        readPtr()->store(0, std::memory_order_release);
        writePtr()->store(0, std::memory_order_release);
    }

    size_t read(void* dst, size_t maxElems) {
        size_t avail = availableToRead();
        size_t n = avail < maxElems ? avail : maxElems;
        if (n == 0) return 0;
        uint64_t r = readPtr()->load(std::memory_order_relaxed);
        size_t off = (size_t)(r % capacityBytes);
        size_t bytes = n * quantum;
        size_t first = capacityBytes - off;
        if (first >= bytes) {
            std::memcpy(dst, dataPtr() + off, bytes);
        } else {
            std::memcpy(dst, dataPtr() + off, first);
            std::memcpy(static_cast<uint8_t*>(dst) + first, dataPtr(), bytes - first);
        }
        readPtr()->store(r + bytes, std::memory_order_release);
        return n;
    }

    size_t write(const void* src, size_t countElems) {
        size_t avail = availableToWrite();
        size_t n = avail < countElems ? avail : countElems;
        if (n == 0) return 0;
        uint64_t w = writePtr()->load(std::memory_order_relaxed);
        size_t off = (size_t)(w % capacityBytes);
        size_t bytes = n * quantum;
        size_t first = capacityBytes - off;
        if (first >= bytes) {
            std::memcpy(dataPtr() + off, src, bytes);
        } else {
            std::memcpy(dataPtr() + off, src, first);
            std::memcpy(dataPtr(), static_cast<const uint8_t*>(src) + first, bytes - first);
        }
        writePtr()->store(w + bytes, std::memory_order_release);
        return n;
    }

    void writeGrantor(AParcel* p, int32_t offset, int64_t extent) const {
        ParcelSpan g(p);
        AParcel_writeInt32(p, 0); // fdIndex
        AParcel_writeInt32(p, offset);
        AParcel_writeInt64(p, extent);
        g.finish();
    }

    void writeDescriptor(AParcel* p) const {
        ParcelSpan mq(p);
        // grantor descriptors array (4 items: READPTR, WRITEPTR, DATAPTR, EVFLAGWORD)
        AParcel_writeInt32(p, 4);
        AParcel_writeInt32(p, 1); writeGrantor(p, (int32_t)kReadPtrOff, 8);
        AParcel_writeInt32(p, 1); writeGrantor(p, (int32_t)kWritePtrOff, 8);
        AParcel_writeInt32(p, 1); writeGrantor(p, (int32_t)kDataOff, (int64_t)capacityBytes);
        AParcel_writeInt32(p, 1); writeGrantor(p, (int32_t)kEvFlagOff, 4);
        // NativeHandle handle (non-null)
        AParcel_writeInt32(p, 1);
        {
            ParcelSpan nh(p);
            AParcel_writeInt32(p, 1); // fds.size() = 1 (ScopedFileDescriptor has no extra non-null int32)
            AParcel_writeParcelFileDescriptor(p, fd);
            AParcel_writeInt32(p, 0); // ints.size() = 0
            nh.finish();
        }
        AParcel_writeInt32(p, (int32_t)quantum);
        AParcel_writeInt32(p, 1); // MQDescriptor flavor: SynchronizedReadWrite = 1
        mq.finish();
    }
};

struct EffectStatusWire {
    int32_t status;
    int32_t fmqConsumed;
    int32_t fmqProduced;
};
static_assert(sizeof(EffectStatusWire) == 12, "IEffect::Status must be 12 bytes");

static int countChannelsFromLayout(int32_t tag, int32_t val) {
    if (tag == 3 || tag == 4 || tag == 5) { // indexMask / layoutMask / voiceMask
        int c = __builtin_popcount((uint32_t)val);
        return c > 0 ? c : 2;
    }
    return 2;
}

// Parse Parameter.Common respecting AIDL parcelable length prefixes at every level
static void parseParameterCommon(const AParcel* p, int32_t& outRate, int32_t& outCh, int64_t& outFrames) {
    int32_t start = AParcel_getDataPosition(p);
    int32_t size = 0;
    if (AParcel_readInt32(p, &size) != STATUS_OK || size < 4) return;
    int32_t end = start + size;
    int32_t session = 0, ioHandle = 0;
    if (AParcel_getDataPosition(p) - start < size) AParcel_readInt32(p, &session);
    if (AParcel_getDataPosition(p) - start < size) AParcel_readInt32(p, &ioHandle);
    // AudioConfig input (non-null marker)
    if (AParcel_getDataPosition(p) - start < size) {
        int32_t hasIn = 0;
        AParcel_readInt32(p, &hasIn);
        if (hasIn != 0) {
            int32_t inStart = AParcel_getDataPosition(p);
            int32_t inSize = 0;
            if (AParcel_readInt32(p, &inSize) == STATUS_OK && inSize >= 4) {
                int32_t hasBase = 0;
                AParcel_readInt32(p, &hasBase);
                if (hasBase != 0) {
                    int32_t bStart = AParcel_getDataPosition(p);
                    int32_t bSize = 0;
                    if (AParcel_readInt32(p, &bSize) == STATUS_OK && bSize >= 4) {
                        int32_t sr = 48000;
                        AParcel_readInt32(p, &sr);
                        if (sr >= 8000 && sr <= 384000) outRate = sr;
                        if (AParcel_getDataPosition(p) - bStart < bSize) {
                            int32_t hasCh = 0;
                            AParcel_readInt32(p, &hasCh);
                            if (hasCh != 0) {
                                int32_t chTag = 0, chVal = 0;
                                AParcel_readInt32(p, &chTag);
                                if (chTag != 0) {
                                    AParcel_readInt32(p, &chVal);
                                    outCh = countChannelsFromLayout(chTag, chVal);
                                }
                            }
                        }
                        AParcel_setDataPosition(p, bStart + bSize);
                    }
                }
                if (AParcel_getDataPosition(p) - inStart < inSize) {
                    int64_t fc = 0;
                    if (AParcel_readInt64(p, &fc) == STATUS_OK && fc >= 16 && fc <= 16384) {
                        outFrames = fc;
                    }
                }
                AParcel_setDataPosition(p, inStart + inSize);
            }
        }
    }
    AParcel_setDataPosition(p, end);
}

class EffectInstance {
public:
    EffectInstance() {
        engine_.prepare(48000.0);
    }
    ~EffectInstance() {
        closeEffect();
    }

    binder_status_t handleOpen(const AParcel* in, AParcel* out, bool isReopen) {
        std::lock_guard<std::mutex> lk(mu_);
        int32_t sr = sampleRate_;
        int32_t ch = channels_;
        int64_t fc = frameCount_;
        if (!isReopen && in) {
            int32_t hasCommon = 0;
            if (AParcel_readInt32(in, &hasCommon) == STATUS_OK && hasCommon != 0) {
                parseParameterCommon(in, sr, ch, fc);
            }
        }
        stopThreadsLocked();
        sampleRate_ = sr;
        channels_ = (ch >= 1 && ch <= 8) ? ch : 2;
        frameCount_ = (fc >= 32 && fc <= 16384) ? fc : 960;

        size_t dataElems = (size_t)frameCount_ * (size_t)channels_ * 4u;
        if (dataElems < 4096u) dataElems = 4096u;
        dataElems = (dataElems + 63u) & ~63u;

        if (!statusMq_.create("spkeq_status", sizeof(EffectStatusWire), 16, true)
            || !inputMq_.create("spkeq_in", sizeof(float), dataElems, false)
            || !outputMq_.create("spkeq_out", sizeof(float), dataElems, false)) {
            statusMq_.destroy();
            inputMq_.destroy();
            outputMq_.destroy();
            AParcel_writeInt32(out, EX_SERVICE_SPECIFIC);
            AParcel_writeString(out, "FMQ alloc failed", 16);
            AParcel_writeInt32(out, -ENOMEM);
            return STATUS_OK;
        }

        engine_.prepare((double)sampleRate_);
        pollParamFile(true);
        pendingRate_.store(0, std::memory_order_relaxed);
        pendingReset_.store(false, std::memory_order_relaxed);
        running_.store(true, std::memory_order_release);
        if (!isReopen) {
            state_.store(kStateIdle, std::memory_order_release);
        }
        worker_ = std::thread(&EffectInstance::workerLoop, this);
        watcher_ = std::thread(&EffectInstance::watcherLoop, this);

        ALOGI("%s ok: sr=%d ch=%d frames=%lld mqElems=%zu lookahead=%d",
              isReopen ? "reopen" : "open", sampleRate_, channels_,
              (long long)frameCount_, dataElems, engine_.lookaheadFrames());

        AParcel_writeInt32(out, EX_NONE);
        AParcel_writeInt32(out, 1); // non-null OpenEffectReturn
        ParcelSpan ret(out);
        AParcel_writeInt32(out, 1); statusMq_.writeDescriptor(out);
        AParcel_writeInt32(out, 1); inputMq_.writeDescriptor(out);
        AParcel_writeInt32(out, 1); outputMq_.writeDescriptor(out);
        ret.finish();
        return STATUS_OK;
    }

    void closeEffect() {
        std::lock_guard<std::mutex> lk(mu_);
        stopThreadsLocked();
        statusMq_.destroy();
        inputMq_.destroy();
        outputMq_.destroy();
        state_.store(kStateInit, std::memory_order_release);
    }

    binder_status_t handleCommand(const AParcel* in, AParcel* out) {
        int8_t cmd = -1;
        AParcel_readByte(in, &cmd);
        std::lock_guard<std::mutex> lk(mu_);
        int8_t st = state_.load(std::memory_order_acquire);
        if (st == kStateInit) {
            AParcel_writeInt32(out, EX_ILLEGAL_STATE);
            AParcel_writeString(out, "Not open", 8);
            return STATUS_OK;
        }
        if (cmd == kCmdStart) {
            pollParamFile(true);
            state_.store(kStateProcessing, std::memory_order_release);
            if (statusMq_.evFlag) gApi.efWake(statusMq_.evFlag, kEfDataMqNotEmpty);
        } else if (cmd == kCmdStop) {
            state_.store(kStateIdle, std::memory_order_release);
            if (statusMq_.evFlag) gApi.efWake(statusMq_.evFlag, kEfDataMqNotEmpty);
        } else if (cmd == kCmdReset) {
            state_.store(kStateIdle, std::memory_order_release);
            pendingReset_.store(true, std::memory_order_release);
            if (statusMq_.evFlag) gApi.efWake(statusMq_.evFlag, kEfDataMqNotEmpty);
        }
        AParcel_writeInt32(out, EX_NONE);
        return STATUS_OK;
    }

    binder_status_t handleSetParameter(const AParcel* in, AParcel* out) {
        int32_t tag = -1;
        if (in && AParcel_readInt32(in, &tag) == STATUS_OK && tag == 0) {
            // Parameter.common updated
            int32_t hasCommon = 0;
            if (AParcel_readInt32(in, &hasCommon) == STATUS_OK && hasCommon != 0) {
                int32_t sr = sampleRate_, ch = channels_;
                int64_t fc = frameCount_;
                parseParameterCommon(in, sr, ch, fc);
                std::lock_guard<std::mutex> lk(mu_);
                if (sr != sampleRate_) {
                    sampleRate_ = sr;
                    pendingRate_.store(sr, std::memory_order_release);
                    ALOGI("sampleRate updated -> %d", sr);
                }
                channels_ = (ch >= 1 && ch <= 8) ? ch : channels_;
            }
        }
        pollParamFile(true);
        AParcel_writeInt32(out, EX_NONE);
        return STATUS_OK;
    }

    binder_status_t handleGetParameter(const AParcel* in, AParcel* out) {
        (void)in;
        AParcel_writeInt32(out, EX_UNSUPPORTED_OPERATION);
        AParcel_writeString(out, "read via status.json", 20);
        return STATUS_OK;
    }

    int8_t state() const { return state_.load(std::memory_order_acquire); }

private:
    void stopThreadsLocked() {
        if (!running_.exchange(false, std::memory_order_acq_rel)) return;
        if (statusMq_.evFlag) {
            gApi.efWake(statusMq_.evFlag, kEfInternalWake | kEfDataMqNotEmpty | kEfStatusNotFull);
        }
        if (worker_.joinable()) worker_.join();
        if (watcher_.joinable()) watcher_.join();
    }

    void pollParamFile(bool force) {
        std::lock_guard<std::mutex> lk(fileMu_);
        struct stat st{};
        if (stat(spkeq::SPKEQ_PARAMS_PATH, &st) != 0) return;
        if (!force && st.st_ino == lastIno_
            && st.st_mtim.tv_sec == lastMtimeSec_
            && st.st_mtim.tv_nsec == lastMtimeNsec_
            && st.st_size == lastSize_) {
            return;
        }
        if (st.st_size != (off_t)sizeof(spkeq::SpkEqParamBlock)) return;
        int fd = open(spkeq::SPKEQ_PARAMS_PATH, O_RDONLY | O_CLOEXEC);
        if (fd < 0) return;
        spkeq::SpkEqParamBlock blk{};
        size_t got = 0;
        uint8_t* dst = reinterpret_cast<uint8_t*>(&blk);
        while (got < sizeof(blk)) {
            ssize_t r = read(fd, dst + got, sizeof(blk) - got);
            if (r <= 0) break;
            got += (size_t)r;
        }
        close(fd);
        if (got != sizeof(blk) || !spkeq::spkeq_validate_params(&blk)) return;

        lastIno_ = st.st_ino;
        lastMtimeSec_ = st.st_mtim.tv_sec;
        lastMtimeNsec_ = st.st_mtim.tv_nsec;
        lastSize_ = st.st_size;

        if (blk.seq == publishedSeq_ && hasPublished_) return;
        uint32_t nextSlot = 1u - activeSlot_.load(std::memory_order_relaxed);
        paramSlots_[nextSlot] = blk;
        activeSlot_.store(nextSlot, std::memory_order_release);
        paramGen_.fetch_add(1u, std::memory_order_release);
        publishedSeq_ = blk.seq;
        hasPublished_ = true;
        ALOGI("loaded params seq=%u flags=0x%x eq=%u/%u mbc=%u vbass=%.2f width=%.2f in=%.1f/%.1f",
              blk.seq, blk.flags, blk.eqCountL, blk.eqCountR, blk.mbcCount,
              blk.vbassAmount, blk.widthAmount, blk.inputGainDbL, blk.inputGainDbR);
    }

    void watcherLoop() {
        while (running_.load(std::memory_order_acquire)) {
            pollParamFile(false);
            for (int i = 0; i < 4 && running_.load(std::memory_order_acquire); ++i) {
                usleep(20000); // 80 ms total poll interval, responsive shutdown within 20 ms
            }
        }
    }

    void workerLoop() {
        setpriority(PRIO_PROCESS, 0, -19);
        static constexpr size_t kChunkMax = 4096;
        std::vector<float> buf(kChunkMax);
        uint32_t appliedGen = 0;

        while (running_.load(std::memory_order_acquire)) {
            uint32_t efState = 0;
            size_t availIn = inputMq_.availableToRead();
            if (availIn == 0) {
                gApi.efWait(statusMq_.evFlag,
                            kEfDataMqNotEmpty | kEfDataMqUpdate | kEfInternalWake,
                            &efState, 200000000LL /* 200 ms safety timeout */, true);
                if (!running_.load(std::memory_order_acquire)) break;
                availIn = inputMq_.availableToRead();
                if (availIn == 0) continue;
            }

            int32_t newRate = pendingRate_.exchange(0, std::memory_order_acq_rel);
            if (newRate > 0) {
                engine_.prepare((double)newRate);
            }
            if (pendingReset_.exchange(false, std::memory_order_acq_rel)) {
                engine_.reset();
            }
            uint32_t gen = paramGen_.load(std::memory_order_acquire);
            if (gen != appliedGen) {
                uint32_t slot = activeSlot_.load(std::memory_order_acquire);
                engine_.applyParams(paramSlots_[slot], appliedGen == 0);
                appliedGen = gen;
            }

            int ch = channels_;
            while (availIn > 0 && running_.load(std::memory_order_acquire)) {
                size_t availOut = outputMq_.availableToWrite();
                if (availOut == 0) break;
                size_t n = availIn;
                if (n > availOut) n = availOut;
                if (n > kChunkMax) n = kChunkMax;
                if (ch > 1) n = (n / (size_t)ch) * (size_t)ch;
                if (n == 0) break;

                size_t got = inputMq_.read(buf.data(), n);
                if (got == 0) break;
                if (state_.load(std::memory_order_acquire) == kStateProcessing && ch == 2) {
                    engine_.processStereo(buf.data(), buf.data(), (int)(got / 2u));
                }
                size_t put = outputMq_.write(buf.data(), got);

                EffectStatusWire st{STATUS_OK, (int32_t)got, (int32_t)put};
                while (statusMq_.write(&st, 1) == 0 && running_.load(std::memory_order_acquire)) {
                    uint32_t dummy = 0;
                    gApi.efWait(statusMq_.evFlag, kEfStatusNotFull | kEfInternalWake,
                                &dummy, 50000000LL, true);
                }
                gApi.efWake(statusMq_.evFlag, kEfStatusNotEmpty);
                availIn = inputMq_.availableToRead();
            }
        }
    }

    std::mutex mu_;
    std::mutex fileMu_;
    FmqRing statusMq_;
    FmqRing inputMq_;
    FmqRing outputMq_;
    std::thread worker_;
    std::thread watcher_;
    std::atomic<bool> running_{false};
    std::atomic<int8_t> state_{kStateInit};
    std::atomic<int32_t> pendingRate_{0};
    std::atomic<bool> pendingReset_{false};

    int32_t sampleRate_ = 48000;
    int32_t channels_ = 2;
    int64_t frameCount_ = 960;

    spkeq::SpkEqParamBlock paramSlots_[2] = {};
    std::atomic<uint32_t> activeSlot_{0};
    std::atomic<uint32_t> paramGen_{0};
    uint32_t publishedSeq_ = 0;
    bool hasPublished_ = false;
    ino_t lastIno_ = 0;
    time_t lastMtimeSec_ = 0;
    long lastMtimeNsec_ = 0;
    off_t lastSize_ = 0;

    spkeq::SpkEqEngine engine_;
};

static std::mutex gRegMu;
static std::unordered_map<void*, EffectInstance*> gInstances; // keyed by VendorSharedPtr.ptr

static void* binderOnCreate(void* args) {
    return args;
}

static void binderOnDestroy(void* userData) {
    auto* inst = static_cast<EffectInstance*>(userData);
    {
        std::lock_guard<std::mutex> lk(gRegMu);
        for (auto it = gInstances.begin(); it != gInstances.end();) {
            if (it->second == inst) it = gInstances.erase(it);
            else ++it;
        }
    }
    delete inst;
}

static binder_status_t binderOnTransact(AIBinder* binder, transaction_code_t code,
                                        const AParcel* in, AParcel* out) {
    auto* inst = static_cast<EffectInstance*>(AIBinder_getUserData(binder));
    if (!inst) return STATUS_BAD_VALUE;
    switch (code) {
        case kTxOpen:
            return inst->handleOpen(in, out, false);
        case kTxReopen:
            return inst->handleOpen(in, out, true);
        case kTxClose:
            inst->closeEffect();
            AParcel_writeInt32(out, EX_NONE);
            return STATUS_OK;
        case kTxGetDescriptor:
            AParcel_writeInt32(out, EX_NONE);
            AParcel_writeInt32(out, 1);
            writeDescriptor(out);
            return STATUS_OK;
        case kTxCommand:
            return inst->handleCommand(in, out);
        case kTxGetState:
            AParcel_writeInt32(out, EX_NONE);
            AParcel_writeByte(out, inst->state());
            return STATUS_OK;
        case kTxSetParameter:
            return inst->handleSetParameter(in, out);
        case kTxGetParameter:
            return inst->handleGetParameter(in, out);
        case kTxGetInterfaceVersion:
            AParcel_writeInt32(out, EX_NONE);
            AParcel_writeInt32(out, kEffectIfaceVersion);
            return STATUS_OK;
        case kTxGetInterfaceHash:
            AParcel_writeInt32(out, EX_NONE);
            AParcel_writeString(out, kEffectIfaceHash, (int32_t)std::strlen(kEffectIfaceHash));
            return STATUS_OK;
        default:
            return STATUS_UNKNOWN_TRANSACTION;
    }
}

static AIBinder_Class* getEffectBinderClass() {
    static AIBinder_Class* cls = AIBinder_Class_define(
        kEffectIfaceDesc, binderOnCreate, binderOnDestroy, binderOnTransact);
    return cls;
}

} // namespace

extern "C" {

__attribute__((visibility("default")))
int32_t queryEffect(const void* in_impl_uuid, void* out_desc) {
    if (!in_impl_uuid || !out_desc) return EX_ILLEGAL_ARGUMENT;
    if (!gApi.init()) return EX_UNSUPPORTED_OPERATION;
    if (!matchesImplUuid(static_cast<const VendorAudioUuid*>(in_impl_uuid))) {
        return EX_ILLEGAL_ARGUMENT;
    }
    AParcel* p = AParcel_create();
    if (!p) return EX_SERVICE_SPECIFIC;
    writeDescriptor(p);
    AParcel_setDataPosition(p, 0);
    binder_status_t st = gApi.readDesc(out_desc, p);
    AParcel_delete(p);
    if (st != STATUS_OK) {
        ALOGE("queryEffect Descriptor::readFromParcel failed st=%d", st);
        return EX_BAD_PARCELABLE;
    }
    return EX_NONE;
}

__attribute__((visibility("default")))
int32_t createEffect(const void* in_impl_uuid, void* out_instance_spp) {
    if (!in_impl_uuid || !out_instance_spp) return EX_ILLEGAL_ARGUMENT;
    if (!gApi.init()) return EX_UNSUPPORTED_OPERATION;
    if (!matchesImplUuid(static_cast<const VendorAudioUuid*>(in_impl_uuid))) {
        return EX_ILLEGAL_ARGUMENT;
    }
    AIBinder_Class* cls = getEffectBinderClass();
    if (!cls) return EX_SERVICE_SPECIFIC;

    auto* inst = new EffectInstance();
    AIBinder* binder = AIBinder_new(cls, inst);
    if (!binder) {
        delete inst;
        return EX_SERVICE_SPECIFIC;
    }
    if (gApi.markVintf) gApi.markVintf(binder);

    VendorSpBinder spb{binder};
    VendorSharedPtr created = gApi.fromBinder(spb);
    AIBinder_decStrong(binder); // BpEffect holds its own strong ref on binder
    if (!created.ptr) {
        ALOGE("IEffect::fromBinder returned null");
        return EX_SERVICE_SPECIFIC;
    }

    auto* dst = static_cast<VendorSharedPtr*>(out_instance_spp);
    void* oldCntrl = dst->cntrl;
    dst->ptr = created.ptr;
    dst->cntrl = created.cntrl;
    created.ptr = nullptr;
    created.cntrl = nullptr;
    if (oldCntrl && gApi.releaseShared) {
        gApi.releaseShared(oldCntrl);
    }
    {
        std::lock_guard<std::mutex> lk(gRegMu);
        gInstances[dst->ptr] = inst;
    }
    ALOGI("createEffect ok ptr=%p", dst->ptr);
    return EX_NONE;
}

__attribute__((visibility("default")))
int32_t destroyEffect(const void* in_instance_spp) {
    if (!in_instance_spp) return EX_ILLEGAL_ARGUMENT;
    const auto* sp = static_cast<const VendorSharedPtr*>(in_instance_spp);
    if (!sp->ptr) return EX_NONE;
    EffectInstance* inst = nullptr;
    {
        std::lock_guard<std::mutex> lk(gRegMu);
        auto it = gInstances.find(sp->ptr);
        if (it != gInstances.end()) {
            inst = it->second;
            gInstances.erase(it);
        }
    }
    if (inst) {
        inst->closeEffect();
    }
    ALOGI("destroyEffect ok ptr=%p", sp->ptr);
    return EX_NONE;
}

} // extern "C"
