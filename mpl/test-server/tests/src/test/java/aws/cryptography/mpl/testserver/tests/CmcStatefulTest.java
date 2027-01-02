package aws.cryptography.mpl.testserver.tests;

import aws.cryptography.mpl.testserver.client.model.CacheType;
import aws.cryptography.mpl.testserver.client.model.DefaultCache;
import aws.cryptography.mpl.testserver.client.model.MPLClientError;
import aws.cryptography.mpl.testserver.client.model.MultiThreadedCache;
import aws.cryptography.mpl.testserver.client.model.NoCache;
import aws.cryptography.mpl.testserver.client.model.SingleThreadedCache;
import aws.cryptography.mpl.testserver.client.model.StormTrackingCache;
import aws.cryptography.mpl.testserver.client.model.TimeUnits;
import aws.cryptography.mpl.testserver.tests.MaterialsCache.Entry;
import aws.cryptography.testserver.tests.Checker;
import aws.cryptography.testserver.tests.Checker.Model;
import aws.cryptography.testserver.tests.Driver;
import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Driver.History;
import aws.cryptography.testserver.tests.KnownBugDeclarations;
import aws.cryptography.testserver.tests.KnownBugGate;
import aws.cryptography.testserver.tests.LanguageServerTarget;
import aws.cryptography.testserver.tests.NotConcurrent;
import aws.cryptography.testserver.tests.Parts;
import aws.cryptography.testserver.tests.Stateful;
import aws.cryptography.testserver.tests.TestClock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.parallel.Isolated;

/**
 * Every materials cache type, checked against a one-thread model of its spec rules.
 *
 * <p>Each test creates one cache on a language server and sends it waves of seeded random calls:
 * PutCacheEntry, GetCacheEntry, DeleteCacheEntry and UpdateUsageMetadata.
 * A wave's calls start together, on one thread each, so they race on the one cache.
 * {@link Checker} then looks for a one-at-a-time order of the calls, consistent with real time,
 * that the cache type's model accepts.
 * The models allow a miss whenever a cache may miss, and reject a hit that the rules forbid:
 * an entry that was never put, was replaced or deleted, is past its expiry, has the wrong usage,
 * or is one more entry than the cache may hold.
 * Each test runs its calls one at a time first, then in parallel.
 * A failure only in the parallel run is a {@code CONCURRENCY BUG}; neither run is retried.
 *
 * <p>A server's clock is the newest Test-Server-Now it got, and never moves on its own.
 * So a storm tracking get that waits for another caller waits until the driver moves the clock
 * ({@link Driver#withClockSteps}): each step is one grace interval, so the next get may fetch.
 * The tests whose names end "as time moves" also move the clock between waves,
 * so entries cross their expiry and grace period.
 * A server whose MPL reads the real clock has the known bug {@value #CUSTOM_CLOCK_BUG}.
 * For it, the models judge each call by the real time it started and ended,
 * with 2 seconds of slack on an expiry and 100 ms on a grace period or grace interval,
 * and the "as time moves" tests skip under that bug.
 * A server keeps one time for all tests, so this class runs alone.
 */
@KeyringFeature({"cmc-types", "cmc-operations"})
@Isolated("a language server keeps one time for every test, so no other test may send it a time")
@Timeout(value = 5, unit = TimeUnit.MINUTES)
public class CmcStatefulTest {

    static final List<String> IDENTIFIERS = List.of("a", "b", "c");
    /** Fewer slots than identifiers, so puts evict entries. */
    static final int ENTRY_CAPACITY = 2;
    static final int WAVES = 9;
    static final int HOUR = 3600;

    /** StormTracking settings, in milliseconds: the grace interval is long enough for a slow server to keep it. */
    static final int GRACE_PERIOD_MILLIS = 60_000;
    static final int GRACE_INTERVAL_MILLIS = 2_000;
    static final int IN_FLIGHT_TTL_MILLIS = 10_000;
    static final int FAN_OUT = 20;

    /**
     * The MPL's Default cache: storm tracking with a 10 second grace period, a 1 second grace interval
     * and a 10 second in-flight TTL.
     */
    static final int DEFAULT_GRACE_PERIOD_MILLIS = 10_000;
    static final int DEFAULT_GRACE_INTERVAL_MILLIS = 1_000;
    static final int DEFAULT_FAN_OUT = 20;
    static final int DEFAULT_IN_FLIGHT_TTL_MILLIS = 10_000;

    /** How far a moving clock moves between waves: well under the 25 second life of a soon entry. */
    static final Duration CLOCK_STEP = Duration.ofSeconds(10);

    /** The known bug of a server whose MPL reads the real clock, not the test clock. */
    static final String CUSTOM_CLOCK_BUG = "custom-clock-not-supported";

    /** The known bug of a server whose MPL clock does not count Unix time, so every entry the tests put has expired. */
    static final String NET_CLOCK_BUG = "net-clock-not-unix-time";

    // -----------------------------------------------------------------------
    // Tests
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[cmc] a SingleThreaded cache follows the local CMC rules, one call at a time {0}")
    @NotConcurrent(reason = "cryptographic-materials-cache.md: the local CMC is NOT thread safe")
    void singleThreadedCacheFollowsLocalCmcRules(Mpl mpl, Driver driver) {
        hitsAnEntryThatExpiresInAnHour(mpl, driver, singleThreaded());
        var cache = newCacheEachRun(mpl, singleThreaded());
        var model = new LocalCmcModel(ENTRY_CAPACITY, followsClock(mpl.languageServer()));
        // Send random puts, gets, deletes and usage updates, one at a time,
        // because the local CMC is not thread safe. Every result must match the model.
        Stateful.of(driver, cache, model).sending(randomCalls(CLOCK_STAYS)).oneAtATimeThenParallel();
    }

    @KeyringTest(name = "[cmc] a MultiThreaded cache follows the local CMC rules under parallel calls {0}")
    void multiThreadedCacheFollowsLocalCmcRules(Mpl mpl, Driver driver) {
        hitsAnEntryThatExpiresInAnHour(mpl, driver, multiThreaded());
        var cache = newCacheEachRun(mpl, multiThreaded());
        var model = new LocalCmcModel(ENTRY_CAPACITY, followsClock(mpl.languageServer()));
        // Send random puts, gets, deletes and usage updates, one at a time, then in parallel.
        // Every result must match the model.
        //= spec/framework/synchronized-local-cryptographic-materials-cache.md#behaviors
        //= type=test
        //# All behaviors MUST be exactly the same as a [Local CMC](local-cryptographic-materials-cache.md),
        //# even if used in a multi-threaded context.
        // parallel calls follow the local CMC rules: succeeds
        Stateful.of(driver, cache, model).sending(randomCalls(CLOCK_STAYS)).oneAtATimeThenParallel();
    }

    @KeyringTest(name = "[cmc] a StormTracking cache tells one caller per grace interval to fetch {0}")
    void stormTrackingCacheFollowsStormTrackingRules(Mpl mpl, Driver driver) {
        hitsAnEntryThatExpiresInAnHour(mpl, driver, stormTracking());
        var cache = newCacheEachRun(mpl, stormTracking());
        var model = new StormTrackingCmcModel(ENTRY_CAPACITY, followsClock(mpl.languageServer()),
            GRACE_PERIOD_MILLIS, GRACE_INTERVAL_MILLIS, FAN_OUT, IN_FLIGHT_TTL_MILLIS);
        // Send random gets that put on a miss, as a caller that fetches does, and a few deletes and usage updates,
        // one at a time, then in parallel. A get that waits for another caller's fetch waits until the clock
        // moves one grace interval. Every result must match the model.
        //= spec/framework/storm-tracking-cryptographic-materials-cache.md#behaviors
        //= type=test
        //# The interface MUST be exactly the same as a [Local CMC](local-cryptographic-materials-cache.md),
        //# even if used in a multi-threaded context, with two exceptions
        // parallel calls follow the local CMC rules, with the storm tracking exceptions: succeeds
        Stateful.of(movesTheClockWhileAGetWaits(mpl, driver, GRACE_INTERVAL_MILLIS), cache, model)
            .sending(randomGetsThatFetch(CLOCK_STAYS, GRACE_PERIOD_MILLIS))
            .oneAtATimeThenParallel();
    }

    @KeyringTest(name = "[cmc] a Default cache tracks storms like a StormTracking cache {0}")
    void defaultCacheFollowsStormTrackingRules(Mpl mpl, Driver driver) {
        hitsAnEntryThatExpiresInAnHour(mpl, driver, defaultCache());
        var cache = newCacheEachRun(mpl, defaultCache());
        var model = new DefaultCmcModel(followsClock(mpl.languageServer()));
        // Send random gets that put on a miss, and a few deletes and usage updates, one at a time, then in parallel.
        // A get that waits for another caller's fetch waits until the clock moves one grace interval.
        // Every result must match the model.
        Stateful.of(movesTheClockWhileAGetWaits(mpl, driver, DEFAULT_GRACE_INTERVAL_MILLIS), cache, model)
            .sending(randomGetsThatFetch(CLOCK_STAYS, DEFAULT_GRACE_PERIOD_MILLIS))
            .oneAtATimeThenParallel();
    }

    @KeyringTest(name = "[cmc] a No cache never returns an entry {0}")
    void noCacheNeverReturnsAnEntry(Mpl mpl, Driver driver) {
        var cache = newCacheEachRun(mpl, noCache());
        var model = new NoCacheModel();
        // Send random puts, gets, deletes and usage updates, one at a time, then in parallel.
        // Every get must miss.
        Stateful.of(driver, cache, model).sending(randomCalls(CLOCK_STAYS)).oneAtATimeThenParallel();
    }

    // With a moving clock: a server whose MPL reads the real clock fails these, under CUSTOM_CLOCK_BUG.

    @KeyringTest(name = "[cmc] a SingleThreaded cache follows the local CMC rules as time moves {0}")
    @NotConcurrent(reason = "cryptographic-materials-cache.md: the local CMC is NOT thread safe")
    void singleThreadedCacheFollowsLocalCmcRulesAsTimeMoves(Mpl mpl, Driver driver) {
        theCacheFollowsTheTestClock(mpl, driver, singleThreaded());
        var cache = newCacheEachRun(mpl, singleThreaded());
        var model = new LocalCmcModel(ENTRY_CAPACITY, true);
        // Send random puts, gets, deletes and usage updates while the clock moves, one at a time,
        // because the local CMC is not thread safe. Every result must match the model.
        Stateful.of(driver, cache, model).sending(randomCalls(CLOCK_MOVES)).oneAtATimeThenParallel();
    }

    @KeyringTest(name = "[cmc] a MultiThreaded cache follows the local CMC rules as time moves {0}")
    void multiThreadedCacheFollowsLocalCmcRulesAsTimeMoves(Mpl mpl, Driver driver) {
        theCacheFollowsTheTestClock(mpl, driver, multiThreaded());
        var cache = newCacheEachRun(mpl, multiThreaded());
        var model = new LocalCmcModel(ENTRY_CAPACITY, true);
        // Send random puts, gets, deletes and usage updates while the clock moves,
        // one at a time, then in parallel. Every result must match the model.
        Stateful.of(driver, cache, model).sending(randomCalls(CLOCK_MOVES)).oneAtATimeThenParallel();
    }

    @KeyringTest(name = "[cmc] a StormTracking cache tracks storms as time moves {0}")
    void stormTrackingCacheFollowsStormTrackingRulesAsTimeMoves(Mpl mpl, Driver driver) {
        theCacheFollowsTheTestClock(mpl, driver, stormTracking());
        var cache = newCacheEachRun(mpl, stormTracking());
        var model = new StormTrackingCmcModel(ENTRY_CAPACITY, true,
            GRACE_PERIOD_MILLIS, GRACE_INTERVAL_MILLIS, FAN_OUT, IN_FLIGHT_TTL_MILLIS);
        // Send random gets that put on a miss, and a few deletes and usage updates, while the clock moves,
        // one at a time, then in parallel. A get that waits for another caller's fetch waits until the clock
        // moves one grace interval. Every result must match the model.
        Stateful.of(movesTheClockWhileAGetWaits(mpl, driver, GRACE_INTERVAL_MILLIS), cache, model)
            .sending(randomGetsThatFetch(CLOCK_MOVES, GRACE_PERIOD_MILLIS))
            .oneAtATimeThenParallel();
    }

    @KeyringTest(name = "[cmc] a Default cache tracks storms as time moves {0}")
    void defaultCacheFollowsStormTrackingRulesAsTimeMoves(Mpl mpl, Driver driver) {
        theCacheFollowsTheTestClock(mpl, driver, defaultCache());
        var cache = newCacheEachRun(mpl, defaultCache());
        var model = new DefaultCmcModel(true);
        // Send random gets that put on a miss, and a few deletes and usage updates, while the clock moves,
        // one at a time, then in parallel. A get that waits for another caller's fetch waits until the clock
        // moves one grace interval. Every result must match the model.
        Stateful.of(movesTheClockWhileAGetWaits(mpl, driver, DEFAULT_GRACE_INTERVAL_MILLIS), cache, model)
            .sending(randomGetsThatFetch(CLOCK_MOVES, DEFAULT_GRACE_PERIOD_MILLIS))
            .oneAtATimeThenParallel();
    }

    // -----------------------------------------------------------------------
    // What the tests send
    // -----------------------------------------------------------------------

    /** For {@link #randomCalls} and {@link #randomGetsThatFetch}: whether the clock moves between waves. */
    static final boolean CLOCK_STAYS = false;
    static final boolean CLOCK_MOVES = true;

    /** A new cache of {@code type} for each run, so no run sees another run's entries. */
    static Supplier<MaterialsCache> newCacheEachRun(Mpl mpl, CacheType type) {
        return () -> mpl.materialsCache(type);
    }

    /** {@link #runLocal}'s waves of random puts, gets, deletes and usage updates. */
    static Stateful.Calls<MaterialsCache, CacheOp, CacheReply> randomCalls(boolean movingClock) {
        return (run, cache) -> runLocal(run, cache, movingClock);
    }

    /** {@link #runStorm}'s waves of random gets that put on a miss, and a few deletes and usage updates. */
    static Stateful.Calls<MaterialsCache, CacheOp, CacheReply> randomGetsThatFetch(boolean movingClock,
            int gracePeriodMillis) {
        return (run, cache) -> runStorm(run, cache, movingClock, gracePeriodMillis);
    }

    /** Whether {@code target}'s server gives its MPL the test clock. */
    static boolean followsClock(LanguageServerTarget target) {
        return !KnownBugDeclarations.shared().exhibits(
            target.language(), target.majorVersion(), target.repo(), CUSTOM_CLOCK_BUG);
    }

    /**
     * The same driver, moving the clock one grace interval whenever a get is blocked.
     * Each step reaches the server through a get on a No cache, which nothing else uses.
     */
    static Driver movesTheClockWhileAGetWaits(Mpl mpl, Driver driver, int graceIntervalMillis) {
        MaterialsCache clockStep = mpl.materialsCache(noCache());
        return driver.withClockSteps(Duration.ofMillis(graceIntervalMillis), () -> clockStep.get("clock step"));
    }

    /**
     * Put an entry that expires in an hour, and check that a get returns it, under {@value #NET_CLOCK_BUG}.
     * Every miss is allowed by the models, so a cache that never hits would pass them while checking nothing.
     */
    static void hitsAnEntryThatExpiresInAnHour(Mpl mpl, Driver driver, CacheType type) {
        KnownBugGate.gateDeclared(NET_CLOCK_BUG, mpl.languageServer(), () -> {
            MaterialsCache cache = mpl.materialsCache(type);
            long now = driver.clock().millis() / 1000;
            put(cache, new Put("hit", "expires in an hour", now - 60, now + HOUR, 0, 0));
            // entry expires in an hour: succeeds
            if (cache.get("hit").isEmpty()) {
                throw new AssertionError("the cache missed an entry that expires in an hour");
            }
        });
    }

    /**
     * Before a test that moves the clock, check under {@value #CUSTOM_CLOCK_BUG} that a cache follows it.
     * A cache of {@code type} gets an entry that expires in an hour, which a get must return,
     * and then the clock moves two hours, after which a get must miss.
     * A server whose MPL reads its own clock fails one of the two, so the test skips there.
     * The test's own checks run only after this passes, so a failed check is never taken for the known bug.
     */
    static void theCacheFollowsTheTestClock(Mpl mpl, Driver driver, CacheType type) {
        KnownBugGate.gateDeclared(CUSTOM_CLOCK_BUG, mpl.languageServer(), () -> {
            TestClock clock = driver.clock();
            MaterialsCache cache = mpl.materialsCache(type);
            long now = clock.millis() / 1000;
            put(cache, new Put("expiry", "expires in an hour", now - 60, now + HOUR, 0, 0));
            // .NET's clock counts from year 1, not 1970, so every entry the tests put has expired for it
            // and every get misses: that MPL reads its own clock, not the test clock.
            if (cache.get("expiry").isEmpty()) {
                throw new AssertionError("the cache missed an entry that expires in an hour by the test clock, "
                    + "so its MPL does not read the test clock");
            }
            clock.advance(Duration.ofSeconds(2 * HOUR));
            // the clock moved past the entry's expiry, so a hit means the MPL read the real clock: fails
            Optional<Entry> got = cache.get("expiry");
            if (got.isPresent()) {
                throw new AssertionError("the cache returned an entry an hour after its expiry, so its MPL "
                    + "does not read the test clock: " + got.get());
            }
        });
    }

    // -----------------------------------------------------------------------
    // Cache types
    // -----------------------------------------------------------------------

    static CacheType singleThreaded() {
        return CacheType.builder()
            .singleThreaded(SingleThreadedCache.builder()
                .entryCapacity(ENTRY_CAPACITY)
                .build())
            .build();
    }

    static CacheType multiThreaded() {
        return CacheType.builder()
            .multiThreaded(MultiThreadedCache.builder()
                .entryCapacity(ENTRY_CAPACITY)
                .build())
            .build();
    }

    static CacheType stormTracking() {
        return CacheType.builder()
            .stormTracking(StormTrackingCache.builder()
                .entryCapacity(ENTRY_CAPACITY)
                .gracePeriod(GRACE_PERIOD_MILLIS)
                .graceInterval(GRACE_INTERVAL_MILLIS)
                .fanOut(FAN_OUT)
                .inFlightTTL(IN_FLIGHT_TTL_MILLIS)
                .sleepMilli(5)
                .timeUnits(TimeUnits.MILLISECONDS)
                .build())
            .build();
    }

    static CacheType defaultCache() {
        return CacheType.builder()
            .defaultMember(DefaultCache.builder()
                .entryCapacity(ENTRY_CAPACITY)
                .build())
            .build();
    }

    static CacheType noCache() {
        return CacheType.builder().no(NoCache.builder().build()).build();
    }

    // -----------------------------------------------------------------------
    // Calls
    // -----------------------------------------------------------------------

    /** One call to a cache. */
    sealed interface CacheOp permits Put, Get, GetOrFetch, Delete, UpdateUsage {
        String identifier();
    }

    /** PutCacheEntry of materials named {@code put}. Times are epoch seconds. */
    record Put(String identifier, String put, long creationTime, long expiryTime, int messagesUsed, int bytesUsed)
            implements CacheOp {
    }

    record Get(String identifier) implements CacheOp {
    }

    /** GetCacheEntry, then on a miss PutCacheEntry of {@code fetch}, as a caller of a storm tracking cache does. */
    record GetOrFetch(String identifier, Put fetch) implements CacheOp {
    }

    record Delete(String identifier) implements CacheOp {
    }

    record UpdateUsage(String identifier, int bytesUsed) implements CacheOp {
    }

    /**
     * What a call returned: a get's entry, or empty on a miss.
     * A {@link GetOrFetch} also has when its get ended and its put started, and what the put threw.
     */
    record CacheReply(Optional<Entry> got, long getEndNanos, long getEndMillis,
            long putStartNanos, long putStartMillis, Throwable putError) {
        /** The reply of a call that returns nothing. */
        static final CacheReply NONE = new CacheReply(null, 0, 0, 0, 0, null);

        static CacheReply got(Optional<Entry> got) {
            return new CacheReply(got, 0, 0, 0, 0, null);
        }

        @Override
        public String toString() {
            String reply = got == null ? "ok" : got.map(Entry::toString).orElse("miss");
            return reply + (putError == null ? "" : ", put threw " + putError);
        }
    }

    static CacheReply send(MaterialsCache cache, CacheOp op) {
        switch (op) {
            case Put put -> {
                put(cache, put);
                return CacheReply.NONE;
            }
            case Get get -> {
                return CacheReply.got(cache.get(get.identifier()));
            }
            case Delete delete -> {
                cache.delete(delete.identifier());
                return CacheReply.NONE;
            }
            case UpdateUsage update -> {
                cache.updateUsageMetadata(update.identifier(), update.bytesUsed());
                return CacheReply.NONE;
            }
            case GetOrFetch getOrFetch -> {
                Optional<Entry> got = cache.get(getOrFetch.identifier());
                long getEndNanos = System.nanoTime();
                long getEndMillis = System.currentTimeMillis();
                if (got.isPresent()) {
                    return new CacheReply(got, getEndNanos, getEndMillis, 0, 0, null);
                }
                long putStartMillis = System.currentTimeMillis();
                long putStartNanos = System.nanoTime();
                Throwable putError = null;
                try {
                    put(cache, getOrFetch.fetch());
                } catch (RuntimeException e) {
                    putError = e;
                }
                return new CacheReply(got, getEndNanos, getEndMillis, putStartNanos, putStartMillis, putError);
            }
        }
    }

    private static void put(MaterialsCache cache, Put put) {
        cache.put(put.identifier(), put.put(), put.creationTime(), put.expiryTime(),
            put.messagesUsed(), put.bytesUsed());
    }

    /**
     * The history with each {@link GetOrFetch} split into its get and, after a miss, its put,
     * so the checker can order other calls between them.
     */
    static History<CacheOp, CacheReply> split(History<CacheOp, CacheReply> history) {
        List<List<Event<CacheOp, CacheReply>>> waves = new ArrayList<>();
        for (List<Event<CacheOp, CacheReply>> wave : history.waves()) {
            List<Event<CacheOp, CacheReply>> events = new ArrayList<>();
            for (Event<CacheOp, CacheReply> e : wave) {
                if (!(e.operation() instanceof GetOrFetch getOrFetch) || e.error() != null) {
                    CacheOp op = e.operation() instanceof GetOrFetch g ? new Get(g.identifier()) : e.operation();
                    events.add(new Event<>(e.wave(), events.size(), op, e.result(), e.error(),
                        e.startNanos(), e.endNanos(), e.startMillis(), e.endMillis(),
                        e.clockMillis(), e.clockEndMillis()));
                    continue;
                }
                // A clock step may come during the get or the put, so each half keeps the call's whole clock range.
                CacheReply reply = e.result();
                events.add(new Event<>(e.wave(), events.size(), new Get(getOrFetch.identifier()),
                    CacheReply.got(reply.got()), null,
                    e.startNanos(), reply.getEndNanos(), e.startMillis(), reply.getEndMillis(),
                    e.clockMillis(), e.clockEndMillis()));
                if (reply.got().isEmpty()) {
                    events.add(new Event<>(e.wave(), events.size(), getOrFetch.fetch(), CacheReply.NONE,
                        reply.putError(),
                        reply.putStartNanos(), e.endNanos(), reply.putStartMillis(), e.endMillis(),
                        e.clockMillis(), e.clockEndMillis()));
                }
            }
            waves.add(events);
        }
        return new History<>(history.seed(), history.parallel(), waves, history.steps());
    }

    // -----------------------------------------------------------------------
    // Plans
    // -----------------------------------------------------------------------

    /**
     * Waves of puts, gets, deletes and usage updates on three identifiers.
     * An entry expires an hour away or expired an hour ago,
     * or, with a moving clock, also 25 seconds away.
     */
    static History<CacheOp, CacheReply> runLocal(Driver driver, MaterialsCache cache, boolean movingClock) {
        TestClock clock = driver.clock();
        // Three kinds of wave, in turn, each on one identifier picked for the wave:
        // puts that race to replace two entries, usage updates that race on one entry, and a mix of every call.
        Driver.Plan<CacheOp> plan = (wave, calls, random) -> {
            String hot = IDENTIFIERS.get(random.nextInt(IDENTIFIERS.size()));
            String other = IDENTIFIERS.get((IDENTIFIERS.indexOf(hot) + 1) % IDENTIFIERS.size());
            List<CacheOp> ops = new ArrayList<>();
            for (int call = 0; call < calls; call++) {
                switch (wave % 3) {
                    case 0 -> ops.add(randomPut(random.nextBoolean() ? hot : other, wave, call, random, clock,
                        movingClock, HOUR, false));
                    case 1 -> ops.add(call < 2 ? new Get(hot) : new UpdateUsage(hot, random.nextInt(100)));
                    default -> {
                        String id = random.nextInt(2) == 0 ? hot : IDENTIFIERS.get(random.nextInt(IDENTIFIERS.size()));
                        int kind = random.nextInt(100);
                        if (kind < 25) {
                            ops.add(randomPut(id, wave, call, random, clock, movingClock, HOUR, true));
                        } else if (kind < 70) {
                            ops.add(new Get(id));
                        } else if (kind < 80) {
                            ops.add(new Delete(id));
                        } else {
                            ops.add(new UpdateUsage(id, random.nextInt(100)));
                        }
                    }
                }
            }
            return ops;
        };
        return driver.run(WAVES, plan, op -> send(cache, op), wave -> advance(clock, movingClock));
    }

    /**
     * Waves of gets that fetch and put on a miss, as a storm tracking cache's callers do,
     * plus a few deletes and usage updates, on two identifiers.
     * A fetched entry expires inside the grace period, an hour away,
     * or, with a moving clock, also 25 seconds away.
     */
    static History<CacheOp, CacheReply> runStorm(Driver driver, MaterialsCache cache, boolean movingClock,
            int gracePeriodMillis) {
        TestClock clock = driver.clock();
        int inGracePeriod = gracePeriodMillis / 2000;
        Driver.Plan<CacheOp> plan = (wave, calls, random) -> {
            List<CacheOp> ops = new ArrayList<>();
            for (int call = 0; call < calls; call++) {
                String id = IDENTIFIERS.get(random.nextInt(2));
                int kind = random.nextInt(100);
                if (kind < 80) {
                    int expiresIn = random.nextBoolean() ? inGracePeriod : HOUR;
                    ops.add(new GetOrFetch(id, randomPut(id, wave, call, random, clock, movingClock, expiresIn, true)));
                } else if (kind < 88) {
                    ops.add(new Delete(id));
                } else {
                    ops.add(new UpdateUsage(id, random.nextInt(100)));
                }
            }
            return ops;
        };
        return split(driver.run(WAVES, plan, op -> send(cache, op), wave -> advance(clock, movingClock)));
    }

    /**
     * A put of an entry that expires in {@code expiresInSeconds}, or with a moving clock in 25 seconds,
     * or, when {@code mayBeExpired}, expired an hour ago.
     */
    private static Put randomPut(String id, int wave, int call, Random random, TestClock clock,
            boolean movingClock, int expiresInSeconds, boolean mayBeExpired) {
        long now = clock.millis() / 1000;
        long expiry = switch (random.nextInt(3)) {
            case 0 -> mayBeExpired ? now - HOUR : now + expiresInSeconds;
            case 1 -> movingClock ? now + 25 : now + expiresInSeconds;
            default -> now + expiresInSeconds;
        };
        return new Put(id, "wave " + wave + " call " + call,
            Math.min(now, expiry) - 60, expiry, random.nextInt(4), random.nextInt(100));
    }

    private static void advance(TestClock clock, boolean movingClock) {
        if (movingClock) {
            clock.advance(CLOCK_STEP);
        }
    }

    // -----------------------------------------------------------------------
    // Models
    // -----------------------------------------------------------------------

    /** What the model knows a cache holds for one identifier: the latest put, and the usage since. */
    record Stored(String put, long creationTime, long expiryTime, int messagesUsed, int bytesUsed, long putEndNanos) {
    }

    /** When the latest miss for an identifier could have happened, which marked it in flight. */
    record Inflight(long earliestMillis, long latestMillis) {
    }

    /**
     * What the cache may hold.
     *
     * @param entries the latest put of each identifier that no miss or delete has removed since
     * @param hitSincePut the identifier of the latest put of any identifier, and the identifiers a get has returned since
     * @param inflight the in-flight identifiers of a storm tracking cache
     * @param recent the stored identifiers, most recently put or hit first, so the least recently used is last
     */
    record CacheState(Map<String, Stored> entries, Set<String> hitSincePut, Map<String, Inflight> inflight,
            List<String> recent) {
        static final CacheState EMPTY = new CacheState(Map.of(), Set.of(), Map.of(), List.of());

        CacheState withEntries(Map<String, Stored> entries) {
            return new CacheState(Map.copyOf(entries), hitSincePut, inflight,
                recent.stream().filter(entries::containsKey).toList());
        }

        CacheState withHits(Set<String> hitSincePut) {
            return new CacheState(entries, Set.copyOf(hitSincePut), inflight, recent);
        }

        CacheState withInflight(Map<String, Inflight> inflight) {
            return new CacheState(entries, hitSincePut, Map.copyOf(inflight), recent);
        }

        /** The same state, with {@code identifier} the most recently used. */
        CacheState used(String identifier) {
            List<String> order = new ArrayList<>(List.of(identifier));
            recent.stream().filter(id -> !id.equals(identifier)).forEach(order::add);
            return new CacheState(entries, hitSincePut, inflight, List.copyOf(order));
        }
    }

    /**
     * The local CMC (SingleThreaded, and MultiThreaded, whose behaviors are the same),
     * from local-cryptographic-materials-cache.md and cryptographic-materials-cache.md.
     */
    static class LocalCmcModel implements Model<CacheState, CacheOp, CacheReply> {

        final int entryCapacity;
        /** Whether the server's MPL reads the test clock, so each call happened at the wave's clock time. */
        final boolean followsClock;

        LocalCmcModel(int entryCapacity, boolean followsClock) {
            this.entryCapacity = entryCapacity;
            this.followsClock = followsClock;
        }

        @Override
        public CacheState initial() {
            return CacheState.EMPTY;
        }

        @Override
        public Checker.Rule rule(CacheState before, Event<CacheOp, CacheReply> event, CacheState after) {
            return CmcRules.rule(this, before, event, after);
        }

        @Override
        public List<Checker.Rule> rules() {
            return CmcRules.rules(this);
        }

        @Override
        public Checker.Cells<CacheState, CacheOp, CacheReply> cells() {
            return CmcCells.cellsOf(this, followsClock);
        }

        @Override
        public Parts parts() {
            return CmcCells.partsOf(this);
        }

        @Override
        public List<CacheState> next(CacheState state, Event<CacheOp, CacheReply> event) {
            if (event.error() != null) {
                return afterError(state, event);
            }
            return switch (event.operation()) {
                case Put put -> List.of(afterPut(state, put, event));
                case Get get -> event.result().got()
                    .map(entry -> afterHit(state, get.identifier(), entry, event))
                    .orElseGet(() -> afterMiss(state, get.identifier(), event));
                case Delete delete -> afterDeletes(state, delete.identifier());
                case UpdateUsage update -> List.of(afterUpdateUsage(state, update));
                case GetOrFetch getOrFetch -> throw new IllegalArgumentException("split the history first");
            };
        }

        /** A local cache has no error to give. */
        List<CacheState> afterError(CacheState state, Event<CacheOp, CacheReply> event) {
            return List.of();
        }

        CacheState afterPut(CacheState state, Put put, Event<CacheOp, CacheReply> event) {
            Map<String, Stored> entries = new HashMap<>(state.entries());
            //= spec/framework/cryptographic-materials-cache.md#put-cache-entry
            //= type=test
            //# The CMC MUST create a new cache entry for the specified cache ID.
            entries.put(put.identifier(), new Stored(put.put(), put.creationTime(), put.expiryTime(),
                put.messagesUsed(), put.bytesUsed(), event.endNanos()));
            // The cache evicts the least-recently used entries, so the entry just put is still stored.
            return state.withEntries(entries).withHits(Set.of(put.identifier())).used(put.identifier());
        }

        /** A local cache misses only when it holds no entry, so the entry is gone. */
        List<CacheState> afterMiss(CacheState state, String identifier, Event<CacheOp, CacheReply> event) {
            return List.of(removed(state, identifier));
        }

        List<CacheState> afterHit(CacheState state, String identifier, Entry entry,
                Event<CacheOp, CacheReply> event) {
            Stored stored = state.entries().get(identifier);
            if (!isLatestPut(stored, entry) || isTtlExpired(stored, event)) {
                return List.of();
            }
            Set<String> hits = new HashSet<>(state.hitSincePut());
            hits.add(identifier);
            if (!fitsEntryCapacity(hits)) {
                return List.of();
            }
            return List.of(state.withHits(hits).used(identifier));
        }

        /** The states a delete may leave. */
        List<CacheState> afterDeletes(CacheState state, String identifier) {
            return List.of(removed(state, identifier));
        }

        CacheState afterUpdateUsage(CacheState state, UpdateUsage update) {
            Stored stored = state.entries().get(update.identifier());
            if (stored == null) {
                return state;
            }
            Map<String, Stored> entries = new HashMap<>(state.entries());
            entries.put(update.identifier(), new Stored(stored.put(), stored.creationTime(), stored.expiryTime(),
                stored.messagesUsed() + 1, stored.bytesUsed() + update.bytesUsed(), stored.putEndNanos()));
            return state.withEntries(entries);
        }

        /** The entry a hit returns is the latest put of its identifier, with the put's times and usage since. */
        boolean isLatestPut(Stored stored, Entry entry) {
            // no cache entry exists for the specified cache ID: fails
            if (stored == null || !stored.put().equals(entry.put())) {
                return false;
            }
            //= spec/framework/cryptographic-materials-cache.md#cache-entry
            //= type=test
            //# A cache entry represents an entry in the cryptographic materials cache
            //# and MUST have the following information.
            //#
            //# - [Materials](#materials)
            //# - [Creation Time](#creation-time)
            //# - [Expiry Time](#expiry-time)
            //# - [Usage Metadata](#usage-metadata)
            if (stored.creationTime() != entry.creationTime() || stored.expiryTime() != entry.expiryTime()) {
                // Creation Time or Expiry Time is not the put's: fails
                return false;
            }
            //= spec/framework/cryptographic-materials-cache.md#put-cache-entry
            //= type=test
            //# The cache entry MUST include all [usage metadata](#usage-metadata)
            //# since this information can not be updated after the put operation.
            //
            //= spec/framework/cryptographic-materials-cache.md#usage-metadata
            //= type=test
            //# Updating usage metadata SHOULD be atomic.
            // usage metadata is the put's plus every update: succeeds
            return stored.messagesUsed() == entry.messagesUsed() && stored.bytesUsed() == entry.bytesUsed();
        }

        /** Whether the entry is clearly past its expiry when the get could have happened. */
        boolean isTtlExpired(Stored stored, Event<CacheOp, CacheReply> event) {
            //= spec/framework/cryptographic-materials-cache.md#time-to-live-ttl
            //= type=test
            //# After a cache entry's TTL has elapsed,
            //# we say that the entry is _TTL-expired_,
            //# and a CMC MUST NOT return the entry to any caller.
            //
            //= spec/framework/cryptographic-materials-cache.md#get-cache-entry
            //= type=test
            //# The CMC MUST validate that the cache entry
            //# has not exceeded it's stored [TTL](#time-to-live-ttl).
            //
            //= spec/framework/local-cryptographic-materials-cache.md#get-cache-entry
            //= type=test
            //# The local CMC MUST NOT return any TTL-expired entry.
            // The Dafny MPL keeps an entry through its expiry second, and a real clock is two seconds apart at most.
            long slack = followsClock ? 0 : 2_000;
            // TTL-expired: fails
            return event.earliestMillis(followsClock) >= (stored.expiryTime() + 1) * 1000 + slack;
        }

        /**
         * Puts are the only calls that add entries,
         * so the latest put's entry and the entries hit since that put were all stored at once.
         */
        boolean fitsEntryCapacity(Set<String> hitSincePut) {
            //= spec/framework/local-cryptographic-materials-cache.md#entry-capacity
            //= type=test
            //# The local CMC MUST NOT store more entries than this value,
            //# except temporarily while performing a Put Cache Entry operation.
            //
            //= spec/framework/local-cryptographic-materials-cache.md#put-cache-entry
            //= type=test
            //# However, before returning, the local CMC MUST evict least-recently used entries
            //# until the number of stored entries does not exceed the entry capacity.
            // more entries than the entry capacity: fails
            return hitSincePut.size() <= entryCapacity;
        }

        static CacheState removed(CacheState state, String identifier) {
            Map<String, Stored> entries = new HashMap<>(state.entries());
            entries.remove(identifier);
            Set<String> hits = new HashSet<>(state.hitSincePut());
            hits.remove(identifier);
            return state.withEntries(entries).withHits(hits);
        }
    }

    /**
     * The storm tracking CMC (StormTracking), from storm-tracking-cryptographic-materials-cache.md.
     * Its gets may miss while the entry is still stored, so a miss does not remove it.
     */
    static class StormTrackingCmcModel extends LocalCmcModel {

        final long gracePeriodMillis;
        final long graceIntervalMillis;
        final int fanOut;
        final long inFlightTtlMillis;

        StormTrackingCmcModel(int entryCapacity, boolean followsClock, long gracePeriodMillis,
                long graceIntervalMillis, int fanOut, long inFlightTtlMillis) {
            super(entryCapacity, followsClock);
            this.gracePeriodMillis = gracePeriodMillis;
            this.graceIntervalMillis = graceIntervalMillis;
            this.fanOut = fanOut;
            this.inFlightTtlMillis = inFlightTtlMillis;
        }

        /**
         * Whether the in-flight keys that the cache still counts fill the fan-out when the get could have happened.
         * A key stops counting once the in-flight TTL has passed since it was marked.
         */
        boolean isFanOutFull(CacheState state, Event<CacheOp, CacheReply> event) {
            long now = event.earliestMillis(followsClock);
            long live = state.inflight().values().stream()
                .filter(inflight -> now < inflight.earliestMillis() + inFlightTtlMillis).count();
            return live >= fanOut;
        }

        /**
         * Only a get that blocked for the in-flight TTL may fail, with a Throttling error, and it changes nothing.
         * A server that sends no error kind may send any MPL error.
         */
        @Override
        List<CacheState> afterError(CacheState state, Event<CacheOp, CacheReply> event) {
            if (!(event.operation() instanceof Get) || !(event.error() instanceof MPLClientError error)
                    || (error.getKind() != null && !"Throttling".equals(error.getKind()))) {
                return List.of();
            }
            // Native Rust fails a get that has blocked for exactly the in-flight TTL, so a wait equal to it is allowed.
            long blockedMillis = event.latestMillis(followsClock) - event.earliestMillis(followsClock);
            long slack = followsClock ? 0 : 100;
            // a get fails before the time spent so far exceeds the Inflight TTL: fails
            return blockedMillis >= inFlightTtlMillis - slack ? List.of(state) : List.of();
        }

        @Override
        CacheState afterPut(CacheState state, Put put, Event<CacheOp, CacheReply> event) {
            Map<String, Inflight> inflight = new HashMap<>(state.inflight());
            //= spec/framework/storm-tracking-cryptographic-materials-cache.md#putcacheentry
            //= type=test
            //# PutCacheEntry MUST mark the key as not in flight.
            inflight.remove(put.identifier());
            return super.afterPut(state, put, event).withInflight(inflight);
        }

        /**
         * The spec does not say whether DeleteCacheEntry marks the key as not in flight.
         * The Dafny MPL does, and the native Rust MPL does not, so either is allowed.
         */
        @Override
        List<CacheState> afterDeletes(CacheState state, String identifier) {
            CacheState removed = removed(state, identifier);
            if (!state.inflight().containsKey(identifier)) {
                return List.of(removed);
            }
            Map<String, Inflight> inflight = new HashMap<>(state.inflight());
            inflight.remove(identifier);
            return List.of(removed, removed.withInflight(inflight));
        }

        @Override
        List<CacheState> afterMiss(CacheState state, String identifier, Event<CacheOp, CacheReply> event) {
            if (isSecondFetchInGraceInterval(state.inflight().get(identifier), event)) {
                return List.of();
            }
            Map<String, Inflight> inflight = new HashMap<>(state.inflight());
            //= spec/framework/storm-tracking-cryptographic-materials-cache.md#in-flight
            //= type=test
            //# Any time the storm tracking CMC returns NoSuchEntry from GetCacheEntry,
            //# that key is said to be `in flight` until that same key is written with PutCacheEntry.
            inflight.put(identifier, new Inflight(event.earliestMillis(followsClock), event.latestMillis(followsClock)));
            return List.of(state.withInflight(inflight));
        }

        @Override
        List<CacheState> afterHit(CacheState state, String identifier, Entry entry,
                Event<CacheOp, CacheReply> event) {
            Stored stored = state.entries().get(identifier);
            if (stored != null && mustFetch(state, stored, state.inflight().get(identifier), event)) {
                return List.of();
            }
            return super.afterHit(state, identifier, entry, event);
        }

        /** Whether a miss came too soon after the miss that put the key in flight. */
        boolean isSecondFetchInGraceInterval(Inflight inflight, Event<CacheOp, CacheReply> event) {
            //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
            //= type=test
            //# - If the key's expiration _is_ [within the grace period](#within-grace-period),
            //#   and the key _is_ inflight
            //#   and the inflight time _is_ [within the grace interval](#within-grace-interval)
            //#   GetCacheEntry MUST return the cache entry.
            //
            //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
            //= type=test
            //# - If the key _is_ inflight
            //#   and the current time _is_ [within the grace interval](#within-grace-interval)
            //#   GetCacheEntry MUST block until a [FanOut](#fanout) slot is available, or the key appears in the cache.
            //
            //= spec/framework/storm-tracking-cryptographic-materials-cache.md#within-grace-interval
            //= type=test
            //# A time `now` MUST be considered within the [grace interval](#grace-interval)
            //# of an inflight entry at `inflight` time
            //# if `now < (inflight + graceInterval)`
            if (inflight == null) {
                // the key _is not_ inflight: succeeds
                return false;
            }
            long slack = followsClock ? 0 : 100;
            // the current time _is_ within the grace interval: fails
            return event.latestMillis(followsClock) < inflight.earliestMillis() + graceIntervalMillis - slack;
        }

        /**
         * Whether the get had to return NoSuchEntry: the entry is in its grace period,
         * and the key is not in flight within the grace interval.
         * A get that started before the entry's put ended may have been waiting for it, and gets it.
         */
        boolean mustFetch(CacheState state, Stored stored, Inflight inflight, Event<CacheOp, CacheReply> event) {
            if (event.startNanos() <= stored.putEndNanos() || !isWithinGracePeriod(stored, event)) {
                return false;
            }
            //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
            //= type=test
            //# - If the number of things inflight is greater than or equal to the [FanOut](#fanout)
            //#   GetCacheEntry MUST return the cache entry.
            if (isFanOutFull(state, event)) {
                // the number of things inflight is greater than or equal to the FanOut: succeeds
                return false;
            }
            //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
            //= type=test
            //# - If the key's expiration _is_ [within the grace period](#within-grace-period),
            //#   and the key _is not_ inflight
            //#   GetCacheEntry MUST return NoSuchEntry and mark that key as inflight at the current time.
            if (inflight == null) {
                // the key _is not_ inflight: fails
                return true;
            }
            //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
            //= type=test
            //# - If the key's expiration _is_ [within the grace period](#within-grace-period),
            //#   and the key _is_ inflight
            //#   and the inflight time _is not_ [within the grace interval](#within-grace-interval)
            //#   GetCacheEntry MUST return NoSuchEntry and update the key as inflight at the current time.
            long slack = followsClock ? 0 : 100;
            // the inflight time _is not_ within the grace interval: fails
            return event.earliestMillis(followsClock) >= inflight.latestMillis() + graceIntervalMillis + slack;
        }

        /** Whether the get clearly happened within the entry's grace period. */
        boolean isWithinGracePeriod(Stored stored, Event<CacheOp, CacheReply> event) {
            //= spec/framework/storm-tracking-cryptographic-materials-cache.md#within-grace-period
            //= type=test
            //# A time `now` MUST be considered within the [grace period](#grace-period) for an entry that expires
            //# at a time `expiry` if `(expiry - gracePeriod) <= now`
            long slack = followsClock ? 0 : 100;
            return event.earliestMillis(followsClock) >= stored.expiryTime() * 1000 - gracePeriodMillis + slack;
        }
    }

    /** The MPL's Default cache: a storm tracking cache with the MPL's default settings. */
    static class DefaultCmcModel extends StormTrackingCmcModel {
        DefaultCmcModel(boolean followsClock) {
            super(ENTRY_CAPACITY, followsClock, DEFAULT_GRACE_PERIOD_MILLIS, DEFAULT_GRACE_INTERVAL_MILLIS,
                DEFAULT_FAN_OUT, DEFAULT_IN_FLIGHT_TTL_MILLIS);
        }
    }

    /** The MPL's No cache: every get misses, and every other call succeeds and changes nothing. */
    static class NoCacheModel implements Model<CacheState, CacheOp, CacheReply> {

        @Override
        public CacheState initial() {
            return CacheState.EMPTY;
        }

        @Override
        public List<CacheState> next(CacheState state, Event<CacheOp, CacheReply> event) {
            if (event.error() != null) {
                return List.of();
            }
            boolean hit = event.operation() instanceof Get && event.result().got().isPresent();
            // nothing should ever be cached: a hit fails
            return hit ? List.of() : List.of(state);
        }

        @Override
        public Checker.Rule rule(CacheState before, Event<CacheOp, CacheReply> event, CacheState after) {
            return CmcRules.noCacheRule(event, after);
        }

        @Override
        public List<Checker.Rule> rules() {
            return CmcRules.NO_CACHE_RULES;
        }

        @Override
        public Checker.Cells<CacheState, CacheOp, CacheReply> cells() {
            return CmcCells.cellsOf(this, true);
        }

        @Override
        public Parts parts() {
            return CmcCells.partsOf(this);
        }
    }
}
