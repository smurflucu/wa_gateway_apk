// Jembatan JNI ke libnode.so. Dibangun tanpa NDK, jadi fungsi libc dideklarasikan sendiri (ABI bionic arm64).
#include <stddef.h>
#include <stdint.h>
#include <jni.h>

extern int _ZN4node5StartEiPPc(int argc, char **argv); // node::Start(int, char**)
extern void *malloc(size_t);
extern void *calloc(size_t, size_t);
extern void *realloc(void *, size_t);
extern void free(void *);
extern int posix_memalign(void **, size_t, size_t);
extern void abort(void) __attribute__((noreturn));
typedef struct { int32_t v[10]; } mutex_t; // pthread_mutex_t bionic LP64: 40 byte, nilai awal nol
extern int pthread_mutex_lock(mutex_t *);
extern int pthread_mutex_unlock(mutex_t *);
extern int pthread_key_create(int *, void (*)(void *));
extern void *pthread_getspecific(int);
extern int pthread_setspecific(int, const void *);

JNIEXPORT jint JNICALL Java_id_nacchu_wagateway_NodeService_startNode(JNIEnv *env, jclass cls, jobjectArray args) {
  (void)cls;
  jsize n = (*env)->GetArrayLength(env, args);
  size_t total = 0;
  for (jsize i = 0; i < n; i++) {
    jstring s = (jstring)(*env)->GetObjectArrayElement(env, args, i);
    total += (size_t)(*env)->GetStringUTFLength(env, s) + 1;
    (*env)->DeleteLocalRef(env, s);
  }
  // libuv mewajibkan semua argumen berada di memori yang bersambung
  char *buf = calloc(total + 1, 1);
  char **argv = calloc((size_t)n + 1, sizeof(char *));
  if (!buf || !argv) return -1;
  char *p = buf;
  for (jsize i = 0; i < n; i++) {
    jstring s = (jstring)(*env)->GetObjectArrayElement(env, args, i);
    const char *c = (*env)->GetStringUTFChars(env, s, 0);
    argv[i] = p;
    for (const char *q = c; *q; q++) *p++ = *q;
    *p++ = 0;
    (*env)->ReleaseStringUTFChars(env, s, c);
    (*env)->DeleteLocalRef(env, s);
  }
  return _ZN4node5StartEiPPc(n, argv);
}

// ---- Emulated TLS: libnode.so membutuhkan __emutls_get_address ----
typedef struct { size_t size, align; uintptr_t index; void *value; } emutls_control;
typedef struct { uintptr_t rounds, size; void *data[]; } emutls_array;
static mutex_t lock;
static int key, key_ready;
static uintptr_t count;

static void destroy(void *ptr) {
  emutls_array *a = ptr;
  // Tunda beberapa putaran supaya destruktor thread lain masih bisa membaca nilainya
  if (a->rounds > 0) { a->rounds--; pthread_setspecific(key, a); return; }
  for (uintptr_t i = 0; i < a->size; i++) free(a->data[i]);
  free(a);
}

__attribute__((visibility("default"))) void *__emutls_get_address(emutls_control *c) {
  uintptr_t index = __atomic_load_n(&c->index, __ATOMIC_ACQUIRE);
  if (!index) {
    pthread_mutex_lock(&lock);
    if (!key_ready) { if (pthread_key_create(&key, destroy)) abort(); key_ready = 1; }
    index = c->index;
    if (!index) { index = ++count; __atomic_store_n(&c->index, index, __ATOMIC_RELEASE); }
    pthread_mutex_unlock(&lock);
  }
  emutls_array *a = pthread_getspecific(key);
  if (!a || a->size < index) {
    uintptr_t old = a ? a->size : 0, size = (index + 2 + 15) / 16 * 16;
    int fresh = !a;
    a = realloc(a, sizeof(*a) + size * sizeof(void *));
    if (!a) abort();
    if (fresh) a->rounds = 2;
    for (uintptr_t i = old; i < size; i++) a->data[i] = 0;
    a->size = size;
    if (pthread_setspecific(key, a)) abort();
  }
  void **slot = &a->data[index - 1];
  if (!*slot) {
    size_t align = c->align < sizeof(void *) ? sizeof(void *) : c->align;
    void *v;
    if (posix_memalign(&v, align, c->size ? c->size : 1)) abort();
    const volatile char *src = c->value;
    volatile char *dst = v;
    for (size_t i = 0; i < c->size; i++) dst[i] = src ? src[i] : 0;
    *slot = v;
  }
  return *slot;
}
