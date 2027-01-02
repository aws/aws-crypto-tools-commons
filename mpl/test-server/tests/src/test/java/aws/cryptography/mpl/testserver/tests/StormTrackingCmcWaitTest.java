package aws.cryptography.mpl.testserver.tests;

import aws.cryptography.mpl.testserver.client.model.CacheType;
import aws.cryptography.mpl.testserver.client.model.MPLClientError;
import aws.cryptography.mpl.testserver.client.model.NoCache;
import aws.cryptography.mpl.testserver.client.model.StormTrackingCache;
import aws.cryptography.mpl.testserver.client.model.TimeUnits;
import aws.cryptography.mpl.testserver.tests.MaterialsCache.Entry;
import aws.cryptography.testserver.tests.KnownBugGate;
import aws.cryptography.testserver.tests.TestClock;
import java.time.Duration;
import java.util.Optional;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.parallel.Isolated;

/**
 * A storm tracking cache's GetCacheEntry that waits for another caller to fetch the key.
 *
 * <p>Each test misses a key once, so the key is in flight, and then sends a second get on its own thread.
 * That get blocks while the key is in flight within the grace interval, and fetches after it.
 * A server's clock is the newest Test-Server-Now it got and never moves on its own,
 * so the test moves the {@link TestClock} itself and sends a get on a No cache to carry the new time.
 * The checks of how long the get waits are by that clock, so they run under the known bug
 * {@value CmcStatefulTest#CUSTOM_CLOCK_BUG} on a server whose MPL reads the real clock.
 * A server keeps one time for all tests, so this class runs alone.
 */
@KeyringFeature({"cmc-types", "cmc-operations"})
@Isolated("a language server keeps one time for every test, so no other test may send it a time")
@Timeout(value = 2, unit = TimeUnit.MINUTES)
public class StormTrackingCmcWaitTest {

    static final String KEY = "key";

    /** Grace period, grace interval and in-flight TTL, in seconds: the blocked get waits until the test ends it. */
    static final int GRACE_PERIOD_SECONDS = 60;
    static final int GRACE_INTERVAL_SECONDS = 10;
    static final int IN_FLIGHT_TTL_SECONDS = 10;

    /**
     * How long the test waits, in real time, before it decides that a get is still blocked.
     * A Dafny server's get wakes every SleepMilli of real time, so this is several times the longest SleepMilli.
     */
    static final Duration STILL_BLOCKED = Duration.ofSeconds(2);

    /** How long the test waits, in real time, for a get that must return. */
    static final Duration RETURNS_WITHIN = Duration.ofSeconds(5);

    /** The known bug of the Dafny Go MPL, whose blocked get spins instead of sleeping. */
    static final String GO_SLEEP_BUG = "go-storm-sleep-nanoseconds";

    /** The known bug of the native Rust MPL, which fails every get of a key whose fetch was abandoned past the in-flight TTL. */
    static final String ABANDONED_FETCH_BUG = "rust-storm-abandoned-fetch";

    @KeyringTest(name = "[cmc] a blocked StormTracking get sleeps SleepMilli milliseconds of the clock {0}")
    void blockedGetSleepsSleepMilli(Mpl mpl, TestClock clock) {
        int sleepMilli = 500;
        MaterialsCache cache = mpl.materialsCache(stormTracking(sleepMilli));
        MaterialsCache clockStep = mpl.materialsCache(noCache());
        cache.get(KEY);
        try (BlockedGet blocked = BlockedGet.start(cache, clock)) {
            KnownBugGate.gateDeclared(CmcStatefulTest.CUSTOM_CLOCK_BUG, mpl.languageServer(), () -> {
                //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
                //= type=test
                //# - If the key _is_ inflight
                //#   and the current time _is_ [within the grace interval](#within-grace-interval)
                //#   GetCacheEntry MUST block until a [FanOut](#fanout) slot is available, or the key appears in the cache.
                // key _is_ inflight and the current time _is_ within the grace interval: blocks
                blocked.assertStillBlocked("before the key appears in the cache");

                long now = clock.millis() / 1000;
                cache.put(KEY, "fetched", now, now + CmcStatefulTest.HOUR, 0, 0);

                // The spec lets a cache wake its waiters on a put. The Rust and Dafny caches check the cache
                // every SleepMilli instead, so these two steps check that the server sleeps by the test clock.
                blocked.assertStillBlocked("after the key appears in the cache, before the clock moves");
                moveClock(clock, clockStep, Duration.ofMillis(sleepMilli - 1));
                blocked.assertStillBlocked("one millisecond before SleepMilli has passed");

                //= spec/framework/storm-tracking-cryptographic-materials-cache.md#sleepmilli
                //= type=test
                //# SleepMilli MUST NOT be affected by [timeUnits](#time units)
                // key appears in the cache, SleepMilli has passed with timeUnits Seconds: succeeds
                moveClock(clock, clockStep, Duration.ofMillis(1));
                Optional<Entry> got = blocked.result();
                if (got.isEmpty() || !"fetched".equals(got.get().put())) {
                    throw new AssertionError("the blocked get did not return the entry put while it waited: " + got);
                }
            });
        }
    }

    @KeyringTest(name = "[cmc] a blocked StormTracking get fails once the in-flight TTL has passed, not before {0}")
    void blockedGetFailsAfterInFlightTtl(Mpl mpl, TestClock clock) {
        MaterialsCache cache = mpl.materialsCache(stormTracking(20));
        MaterialsCache clockStep = mpl.materialsCache(noCache());
        cache.get(KEY);
        try (BlockedGet blocked = BlockedGet.start(cache, clock)) {
            KnownBugGate.gateDeclared(CmcStatefulTest.CUSTOM_CLOCK_BUG, mpl.languageServer(), () -> {
                blocked.assertStillBlocked("before the clock moves");

                //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
                //= type=test
                //# - If the key _is_ inflight
                //#   and the time spent so far exceeds the [Inflight TTL](#inflight-ttl), the operation MUST fail.
                // the time spent so far does not exceed the Inflight TTL: blocks
                moveClock(clock, clockStep, Duration.ofSeconds(IN_FLIGHT_TTL_SECONDS).minusMillis(1));
                blocked.assertStillBlocked("one millisecond before the in-flight TTL has passed");

                // the time spent so far exceeds the Inflight TTL: fails
                moveClock(clock, clockStep, Duration.ofSeconds(1));
                MPLClientError error = blocked.error();
                MplErrors.expectError(mpl.languageServer(), error).matches(MplErrors.IN_FLIGHT_TTL_EXCEEDED_ERROR);
            });
        }
    }

    @KeyringTest(name = "[cmc] a StormTracking get after an abandoned fetch fetches, past the in-flight TTL {0}")
    void getAfterAbandonedFetchFetches(Mpl mpl, TestClock clock) {
        MaterialsCache cache = mpl.materialsCache(stormTracking(20));
        // The caller told to fetch never puts, so the key stays in flight.
        cache.get(KEY);
        clock.advance(Duration.ofSeconds(IN_FLIGHT_TTL_SECONDS + 1));
        try (BlockedGet next = BlockedGet.start(cache, clock)) {
            KnownBugGate.gateDeclared(CmcStatefulTest.CUSTOM_CLOCK_BUG, mpl.languageServer(), () ->
                KnownBugGate.gateDeclared(ABANDONED_FETCH_BUG, mpl.languageServer(), () -> {
                    //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
                    //= type=test
                    //# - If the key _is_ inflight
                    //#   and the current time _is not_ [within the grace interval](#within-grace-interval)
                    //#   GetCacheEntry MUST return NoSuchEntry and update the key as inflight at the current time.
                    // the key _is_ inflight and the current time _is not_ within the grace interval: succeeds
                    Optional<Entry> got = next.result();
                    if (got.isPresent()) {
                        throw new AssertionError("the get returned an entry that was never put: " + got.get());
                    }
                }));
        }
    }

    @KeyringTest(name = "[cmc] a blocked StormTracking get sleeps instead of spinning {0}")
    void blockedGetDoesNotSpin(Mpl mpl, TestClock clock) {
        MaterialsCache cache = mpl.materialsCache(stormTracking(20));
        MaterialsCache clockStep = mpl.materialsCache(noCache());
        cache.get(KEY);
        try (BlockedGet blocked = BlockedGet.start(cache, clock)) {
            try {
                // A get that spins uses about one core for the whole wait.
                // One that sleeps between checks of the cache uses almost none.
                // A JVM or .NET server may spend one span on JIT or GC, so the get spins only if two spans in a row are busy.
                String busy = busySpan(mpl, blocked);
                String busyAgain = busy == null ? null : busySpan(mpl, blocked);
                KnownBugGate.gateDeclared(GO_SLEEP_BUG, mpl.languageServer(), () -> {
                    if (busyAgain != null) {
                        throw new AssertionError("the server used " + busy + " and then " + busyAgain
                            + " while one get was blocked, so the get spins instead of sleeping");
                    }
                });
            } finally {
                // Let the blocked get return, so it does not keep the server busy.
                long now = clock.millis() / 1000;
                cache.put(KEY, "fetched", now, now + CmcStatefulTest.HOUR, 0, 0);
                moveClock(clock, clockStep, Duration.ofSeconds(1));
            }
        }
    }

    /**
     * Measure the server's CPU time over {@link #STILL_BLOCKED} while {@code blocked} stays blocked.
     *
     * @return "N ms of CPU time in M ms" when the server used at least half the span, or null
     */
    static String busySpan(Mpl mpl, BlockedGet blocked) {
        long cpuStart = mpl.processCpuTimeMillis();
        long realStart = System.nanoTime();
        blocked.assertStillBlocked("while the test measures the server's CPU time");
        long cpuMillis = mpl.processCpuTimeMillis() - cpuStart;
        long realMillis = Duration.ofNanos(System.nanoTime() - realStart).toMillis();
        return cpuMillis * 2 >= realMillis ? cpuMillis + " ms of CPU time in " + realMillis + " ms" : null;
    }

    /** Move the clock by {@code by}, and send a request that carries the new time. */
    static void moveClock(TestClock clock, MaterialsCache clockStep, Duration by) {
        clock.advance(by);
        clockStep.get("clock step");
    }

    static CacheType stormTracking(int sleepMilli) {
        return CacheType.builder()
            .stormTracking(StormTrackingCache.builder()
                .entryCapacity(CmcStatefulTest.ENTRY_CAPACITY)
                .gracePeriod(GRACE_PERIOD_SECONDS)
                .graceInterval(GRACE_INTERVAL_SECONDS)
                .fanOut(20)
                .inFlightTTL(IN_FLIGHT_TTL_SECONDS)
                .sleepMilli(sleepMilli)
                .timeUnits(TimeUnits.SECONDS)
                .build())
            .build();
    }

    static CacheType noCache() {
        return CacheType.builder().no(NoCache.builder().build()).build();
    }

    /** A GetCacheEntry of {@link #KEY}, sent on its own thread with the test's clock. */
    static final class BlockedGet implements AutoCloseable {
        private final ExecutorService thread;
        private final Future<Optional<Entry>> get;

        private BlockedGet(ExecutorService thread, Future<Optional<Entry>> get) {
            this.thread = thread;
            this.get = get;
        }

        static BlockedGet start(MaterialsCache cache, TestClock clock) {
            ExecutorService thread = Executors.newSingleThreadExecutor(call -> {
                Thread daemon = new Thread(call, "blocked get");
                daemon.setDaemon(true);
                return daemon;
            });
            return new BlockedGet(thread, thread.submit(() -> {
                try (TestClock.Binding binding = clock.bind()) {
                    return cache.get(KEY);
                }
            }));
        }

        /** Fail when the get returns within {@link #STILL_BLOCKED}. */
        void assertStillBlocked(String when) {
            try {
                Optional<Entry> got = get.get(STILL_BLOCKED.toMillis(), TimeUnit.MILLISECONDS);
                throw new AssertionError("the get returned " + got + " " + when);
            } catch (TimeoutException blocked) {
                return;
            } catch (ExecutionException e) {
                throw new AssertionError("the get failed " + when, e.getCause());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(e);
            }
        }

        /** What the get returns within {@link #RETURNS_WITHIN}. */
        Optional<Entry> result() {
            try {
                return get.get(RETURNS_WITHIN.toMillis(), TimeUnit.MILLISECONDS);
            } catch (TimeoutException blocked) {
                throw new AssertionError("the get is still blocked after " + RETURNS_WITHIN);
            } catch (ExecutionException e) {
                throw new AssertionError("the get failed", e.getCause());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(e);
            }
        }

        /** The MPL error that the get fails with within {@link #RETURNS_WITHIN}. */
        MPLClientError error() {
            try {
                Optional<Entry> got = get.get(RETURNS_WITHIN.toMillis(), TimeUnit.MILLISECONDS);
                throw new AssertionError("the get returned " + got + " instead of failing");
            } catch (TimeoutException blocked) {
                throw new AssertionError("the get is still blocked after " + RETURNS_WITHIN);
            } catch (ExecutionException e) {
                if (e.getCause() instanceof MPLClientError error) {
                    return error;
                }
                throw new AssertionError("the get failed without an MPL error", e.getCause());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(e);
            }
        }

        @Override
        public void close() {
            thread.shutdownNow();
        }
    }
}
