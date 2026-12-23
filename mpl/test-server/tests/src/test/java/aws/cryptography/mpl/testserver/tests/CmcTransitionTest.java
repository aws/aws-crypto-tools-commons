package aws.cryptography.mpl.testserver.tests;

import aws.cryptography.mpl.testserver.client.model.CacheType;
import aws.cryptography.mpl.testserver.client.model.NoCache;
import aws.cryptography.mpl.testserver.tests.CmcCells.Call;
import aws.cryptography.mpl.testserver.tests.CmcCells.Cell;
import aws.cryptography.mpl.testserver.tests.CmcCells.Kind;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheOp;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheReply;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheState;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Delete;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Get;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Put;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.StormTrackingCmcModel;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.UpdateUsage;
import aws.cryptography.testserver.tests.Checker;
import aws.cryptography.testserver.tests.Checker.Model;
import aws.cryptography.testserver.tests.Driver;
import aws.cryptography.testserver.tests.Driver.ClockStep;
import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Driver.History;
import aws.cryptography.testserver.tests.KnownBugDeclarations;
import aws.cryptography.testserver.tests.KnownBugGate;
import aws.cryptography.testserver.tests.LanguageServerTarget;
import aws.cryptography.testserver.tests.StatefulRunLog;
import aws.cryptography.testserver.tests.TestClock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.parallel.Isolated;

/**
 * One test for each cell of each cache type's input space, on every server.
 *
 * <p>A cell is what the cache model's state says about one key, like "entry in grace period, not in flight",
 * and one kind of call on that key, like "get".
 * {@link CmcCells} walks each model from the empty cache to find every cell that can be reached,
 * and the shortest list of calls that reaches each one, and saves them under src/test/resources/transition-maps.
 * Each test sends one cell's calls to a new cache, one at a time, then the cell's call,
 * and {@link Checker} checks them against the model.
 * Every call must also match a rule that the spec requires in its state,
 * so a call that the model allows but that leaves the cache in another state fails.
 *
 * <p>The tests are grouped by the rule that the cell's call matches, so each test carries that rule's spec quote.
 * A cell whose calls move the clock fails on a server whose MPL reads the real clock,
 * under the known bug {@value CmcStatefulTest#CUSTOM_CLOCK_BUG}.
 * A cell where some get must hit fails on a server whose clock makes every entry expired,
 * under the known bug {@value CmcStatefulTest#NET_CLOCK_BUG}.
 * A get of a key whose fetch was abandoned past the in-flight TTL fails on the native Rust server,
 * under the known bug {@value StormTrackingCmcWaitTest#ABANDONED_FETCH_BUG}.
 * A server keeps one time for all tests, so this class runs alone.
 */
@KeyringFeature({"cmc-types", "cmc-operations"})
@Isolated("a language server keeps one time for every test, so no other test may send it a time")
@Timeout(value = 2, unit = TimeUnit.MINUTES)
public class CmcTransitionTest {

    /** How long a get that blocks may take, in real time, after the test moves the clock. */
    static final Duration CALL_LIMIT = Duration.ofSeconds(2);

    /** How long the test waits, in real time, for a get that blocks to reach the server before it moves the clock. */
    static final Duration BEFORE_CLOCK_STEP = Duration.ofMillis(500);

    /** How long a call that the spec says returns at once may take, in real time. Shorter than any grace interval. */
    static final Duration RETURNS_AT_ONCE = Duration.ofMillis(800);

    /** One cell of one cache type, and its place in that cache type's map, which names its run file. */
    record CellCase(Kind kind, int index, Cell cell) {
        @Override
        public String toString() {
            return kind.component + ", " + cell;
        }
    }

    // -----------------------------------------------------------------------
    // The cells, grouped by the rule that the cell's call matches
    // -----------------------------------------------------------------------

    static List<CellCase> cells(Set<String> rules) {
        List<CellCase> out = new ArrayList<>();
        for (Kind kind : Kind.values()) {
            List<Cell> cells = CmcCells.read(TransitionMapTest.saved(kind));
            for (int i = 0; i < cells.size(); i++) {
                Cell cell = cells.get(i);
                String rule = cell.rules().isEmpty() ? "clock step" : cell.rules().get(0);
                if (rules.contains(rule)) {
                    out.add(new CellCase(kind, i, cell));
                }
            }
        }
        return out;
    }

    static List<CellCase> puts() {
        return cells(Set.of("put", "storm-put"));
    }

    static List<CellCase> hits() {
        return cells(Set.of("hit", "storm-hit"));
    }

    static List<CellCase> missesWithNoEntry() {
        return cells(Set.of("miss-no-entry", "storm-miss-no-entry"));
    }

    static List<CellCase> missesPastTtl() {
        return cells(Set.of("miss-expired"));
    }

    static List<CellCase> missesOfAnEvictedEntry() {
        return cells(Set.of("miss-evicted", "storm-miss-before-grace-period"));
    }

    static List<CellCase> hitsInsideTheGraceInterval() {
        return cells(Set.of("storm-hit-in-interval"));
    }

    static List<CellCase> hitsWithTheFanOutFull() {
        return cells(Set.of("storm-hit-fan-out-full"));
    }

    static List<CellCase> missesWithTheKeyNotInFlight() {
        return cells(Set.of("storm-miss-not-in-flight"));
    }

    static List<CellCase> missesPastTheGraceInterval() {
        return cells(Set.of("storm-miss-interval-passed"));
    }

    static List<CellCase> missesWithNoEntryPastTheGraceInterval() {
        return cells(Set.of("storm-miss-no-entry-interval-passed"));
    }

    static List<CellCase> failuresPastTheInFlightTtl() {
        return cells(Set.of("storm-in-flight-ttl"));
    }

    static List<CellCase> deletes() {
        return cells(Set.of("delete", "storm-delete-keeps-in-flight", "storm-delete-clears-in-flight"));
    }

    static List<CellCase> updates() {
        return cells(Set.of("update", "update-no-entry"));
    }

    static List<CellCase> noCacheCalls() {
        return cells(Set.of("no-cache-miss", "no-cache-other"));
    }

    static List<CellCase> clockSteps() {
        return cells(Set.of("clock step"));
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "puts")
    void putCreatesAnEntry(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/cryptographic-materials-cache.md#put-cache-entry
        //= type=test
        //# The CMC MUST create a new cache entry for the specified cache ID.
        //
        //= spec/framework/storm-tracking-cryptographic-materials-cache.md#putcacheentry
        //= type=test
        //# PutCacheEntry MUST mark the key as not in flight.
        // create a new cache entry, mark the key as not in flight: succeeds
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "hits")
    void getReturnsAnEntryThatIsNotTtlExpired(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/local-cryptographic-materials-cache.md#get-cache-entry
        //= type=test
        //# The local CMC MUST NOT return any TTL-expired entry.
        // not TTL-expired: succeeds
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "missesWithNoEntry")
    void getWithNoEntryMisses(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/storm-tracking-cryptographic-materials-cache.md#in-flight
        //= type=test
        //# Any time the storm tracking CMC returns NoSuchEntry from GetCacheEntry,
        //# that key is said to be `in flight` until that same key is written with PutCacheEntry.
        // returns NoSuchEntry: succeeds
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "missesPastTtl")
    void getOfATtlExpiredEntryMisses(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/cryptographic-materials-cache.md#time-to-live-ttl
        //= type=test
        //# After a cache entry's TTL has elapsed,
        //# we say that the entry is _TTL-expired_,
        //# and a CMC MUST NOT return the entry to any caller.
        // TTL-expired: fails
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "missesOfAnEvictedEntry")
    void getOfALeastRecentlyUsedEntryMisses(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/local-cryptographic-materials-cache.md#put-cache-entry
        //= type=test
        //# However, before returning, the local CMC MUST evict least-recently used entries
        //# until the number of stored entries does not exceed the entry capacity.
        // least-recently used entry: fails
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "hitsInsideTheGraceInterval")
    void getInsideTheGraceIntervalHits(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
        //= type=test
        //# - If the key's expiration _is_ [within the grace period](#within-grace-period),
        //#   and the key _is_ inflight
        //#   and the inflight time _is_ [within the grace interval](#within-grace-interval)
        //#   GetCacheEntry MUST return the cache entry.
        // within the grace period, inflight, within the grace interval: succeeds
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "hitsWithTheFanOutFull")
    void getWithTheFanOutFullHits(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
        //= type=test
        //# - If the number of things inflight is greater than or equal to the [FanOut](#fanout)
        //#   GetCacheEntry MUST return the cache entry.
        // the number of things inflight is greater than or equal to the FanOut: succeeds
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "missesWithTheKeyNotInFlight")
    void getInTheGracePeriodWithTheKeyNotInFlightMisses(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
        //= type=test
        //# - If the key's expiration _is_ [within the grace period](#within-grace-period),
        //#   and the key _is not_ inflight
        //#   GetCacheEntry MUST return NoSuchEntry and mark that key as inflight at the current time.
        // within the grace period, not inflight: returns NoSuchEntry
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "missesPastTheGraceInterval")
    void getPastTheGraceIntervalMisses(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
        //= type=test
        //# - If the key's expiration _is_ [within the grace period](#within-grace-period),
        //#   and the key _is_ inflight
        //#   and the inflight time _is not_ [within the grace interval](#within-grace-interval)
        //#   GetCacheEntry MUST return NoSuchEntry and update the key as inflight at the current time.
        // inflight, not within the grace interval: returns NoSuchEntry
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "missesWithNoEntryPastTheGraceInterval")
    void getWithNoEntryPastTheGraceIntervalMisses(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
        //= type=test
        //# - If the key _is_ inflight
        //#   and the current time _is not_ [within the grace interval](#within-grace-interval)
        //#   GetCacheEntry MUST return NoSuchEntry and update the key as inflight at the current time.
        // the key _is_ inflight, the current time _is not_ within the grace interval: returns NoSuchEntry
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "failuresPastTheInFlightTtl")
    void getPastTheInFlightTtlFails(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/storm-tracking-cryptographic-materials-cache.md#getcacheentry
        //= type=test
        //# - If the key _is_ inflight
        //#   and the time spent so far exceeds the [Inflight TTL](#inflight-ttl), the operation MUST fail.
        // inflight, the time spent so far exceeds the Inflight TTL: fails
        check(mpl, clock, cell);
    }

    // No spec rule says what DeleteCacheEntry does to the entry, and the model lets it keep or clear the in-flight mark.
    @KeyringTest(name = "[cmc] {0} {1}", inputs = "deletes")
    void deleteRemovesTheEntry(Mpl mpl, TestClock clock, CellCase cell) {
        check(mpl, clock, cell);
    }

    @KeyringTest(name = "[cmc] {0} {1}", inputs = "updates")
    void updateUsageMetadataAddsToTheEntry(Mpl mpl, TestClock clock, CellCase cell) {
        //= spec/framework/cryptographic-materials-cache.md#usage-metadata
        //= type=test
        //# Updating usage metadata SHOULD be atomic.
        // updating usage metadata: succeeds
        check(mpl, clock, cell);
    }

    // Only the Smithy model's doc says what a No cache does: "Nothing should ever be cached."
    @KeyringTest(name = "[cmc] {0} {1}", inputs = "noCacheCalls")
    void noCacheCachesNothing(Mpl mpl, TestClock clock, CellCase cell) {
        check(mpl, clock, cell);
    }

    // A clock step is no call to the cache, so it matches no spec rule. The get after it shows the state it moved to.
    @KeyringTest(name = "[cmc] {0} {1}", inputs = "clockSteps")
    void clockStepMovesTheKeyToItsNextState(Mpl mpl, TestClock clock, CellCase cell) {
        check(mpl, clock, cell);
    }

    // -----------------------------------------------------------------------
    // Running a cell
    // -----------------------------------------------------------------------

    /** Run a cell on {@code mpl}'s server, under the known bug that the server's clock gives it, if any. */
    static void check(Mpl mpl, TestClock clock, CellCase cell) {
        LanguageServerTarget server = mpl.languageServer();
        KnownBugDeclarations bugs = KnownBugDeclarations.shared();
        boolean netClock = bugs.exhibits(server.language(), server.majorVersion(), server.repo(), CmcStatefulTest.NET_CLOCK_BUG);
        boolean realClock = bugs.exhibits(server.language(), server.majorVersion(), server.repo(), CmcStatefulTest.CUSTOM_CLOCK_BUG);
        boolean abandonedFetch = bugs.exhibits(server.language(), server.majorVersion(), server.repo(),
            StormTrackingCmcWaitTest.ABANDONED_FETCH_BUG);
        if (netClock && cell.cell().expectsHit()) {
            KnownBugGate.gateDeclared(CmcStatefulTest.NET_CLOCK_BUG, server, () -> run(mpl, clock, cell, !realClock));
        } else if (realClock && cell.cell().needsClock()) {
            // Some cells whose path moves the clock end in a call that never shows the time, like a put.
            // So the check first shows that the server's MPL does not follow the test clock, which is the bug.
            KnownBugGate.gateDeclared(CmcStatefulTest.CUSTOM_CLOCK_BUG, server, () -> {
                followsTheTestClock(mpl, clock);
                run(mpl, clock, cell, false);
            });
        } else if (abandonedFetch && failsUnderTheAbandonedFetchBug(cell.cell())) {
            KnownBugGate.gateDeclared(StormTrackingCmcWaitTest.ABANDONED_FETCH_BUG, server, () -> run(mpl, clock, cell, !realClock));
        } else {
            run(mpl, clock, cell, !realClock);
        }
    }

    /**
     * Whether the cell's get is one that the known bug {@value StormTrackingCmcWaitTest#ABANDONED_FETCH_BUG} fails at once:
     * the key has no entry that the cache may return,
     * the key went in flight more than the in-flight TTL ago,
     * and no call on another key came after the last call on the key.
     * A call on another key makes the native Rust cache drop the key's in-flight mark, so its get then misses as the spec requires.
     */
    static boolean failsUnderTheAbandonedFetchBug(Cell cell) {
        if (!cell.operation().equals("get") || !cell.state().contains(CmcCells.IN_FLIGHT_TTL_PASSED)
                || !(cell.state().startsWith(CmcCells.NO_ENTRY) || cell.state().startsWith(CmcCells.EXPIRED)
                    || cell.state().startsWith(CmcCells.EVICTED))) {
            return false;
        }
        List<Call> path = cell.path();
        int last = path.size() - 1;
        while (last >= 0 && !CmcCells.KEY.equals(path.get(last).key())) {
            last--;
        }
        return path.subList(last + 1, path.size()).stream().allMatch(call -> call.op().equals("clock step"));
    }

    /**
     * Send the cell's calls to a new cache, one at a time, check them with the model, and check that each call
     * matched a rule that the spec requires in its state.
     */
    static void run(Mpl mpl, TestClock clock, CellCase cellCase, boolean followsClock) {
        Cell cell = cellCase.cell();
        Model<CacheState, CacheOp, CacheReply> model = cellCase.kind().model.apply(followsClock);
        MaterialsCache cache = mpl.materialsCache(cellCase.kind().type.get());
        MaterialsCache clockStep = mpl.materialsCache(CacheType.builder().no(NoCache.builder().build()).build());
        List<Event<CacheOp, CacheReply>> events = new ArrayList<>();
        List<Call> sent = new ArrayList<>();
        List<ClockStep> steps = new ArrayList<>();
        ExecutorService thread = Executors.newSingleThreadExecutor(call -> {
            Thread daemon = new Thread(call, "cell call");
            daemon.setDaemon(true);
            return daemon;
        });
        try {
            for (Call call : cell.calls()) {
                if (call.op().equals("clock step")) {
                    moveClock(clock, clockStep, call.millis(), steps);
                    continue;
                }
                CacheOp op = operation(model, clock, call, events.size());
                events.add(send(thread, cache, clockStep, clock, op, call, events.size(), steps));
                sent.add(call);
            }
        } finally {
            thread.shutdownNow();
        }
        Checker.Verdict verdict = Checker.check(model, new History<>(0, false, List.of(events), steps));
        StatefulRunLog.writeFixed(new Driver.Subject(CmcTransitionTest.class.getName(),
            cellCase.kind().component + "." + cellCase.index(), mpl.languageServer().label()), cell.id(), verdict);
        if (!verdict.passed()) {
            throw new AssertionError("cell \"" + cell.id() + "\": no order of its calls fits the model.\n" + verdict.failure());
        }
        List<Checker.Step<?, ?, ?>> order = new ArrayList<>(verdict.run().order());
        for (int i = 0; i < sent.size(); i++) {
            Checker.Step<?, ?, ?> step = order.get(i);
            Call call = sent.get(step.event().index());
            String rule = step.rule() == null ? null : step.rule().id();
            if (!call.expect().isEmpty() && !call.expect().contains(rule)) {
                throw new AssertionError("cell \"" + cell.id() + "\": " + call.text() + " matched rule " + rule
                    + ", but in its state the spec requires " + String.join(" or ", call.expect())
                    + ". It returned " + (step.event().error() != null ? step.event().error() : step.event().result()) + ".");
            }
        }
    }

    /** The call to send for {@code call}, with times relative to the test clock now. */
    static CacheOp operation(Model<CacheState, CacheOp, CacheReply> model, TestClock clock, Call call, int index) {
        String key = call.key();
        return switch (call.op()) {
            case "get" -> new Get(key);
            case "delete" -> new Delete(key);
            case "update usage" -> new UpdateUsage(key, 10);
            case "put" -> {
                long now = clock.millis() / 1000;
                int grace = model instanceof StormTrackingCmcModel storm ? (int) (storm.gracePeriodMillis / 2000) : 0;
                long expiry = switch (call.expiry()) {
                    case "fresh" -> now + CmcStatefulTest.HOUR;
                    case "grace" -> now + grace;
                    default -> now - CmcStatefulTest.HOUR;
                };
                yield new Put(key, "fixed put " + index, Math.min(now, expiry) - 60, expiry, 0, 0);
            }
            default -> throw new IllegalArgumentException("no call " + call.op());
        };
    }

    /**
     * Send one call on its own thread, so a call that blocks cannot hang the test.
     * A get that the map says blocks is ended by moving the clock once it has reached the server.
     */
    static Event<CacheOp, CacheReply> send(ExecutorService thread, MaterialsCache cache, MaterialsCache clockStep,
            TestClock clock, CacheOp op, Call call, int index, List<ClockStep> steps) {
        long[] times = new long[5];
        Future<CacheReply> future = thread.submit(() -> {
            try (TestClock.Binding binding = clock.bind()) {
                times[0] = clock.millis();
                times[1] = System.currentTimeMillis();
                times[2] = System.nanoTime();
                return CmcStatefulTest.send(cache, op);
            }
        });
        CacheReply reply = null;
        Throwable error = null;
        try {
            if (call.blocks()) {
                try {
                    reply = future.get(BEFORE_CLOCK_STEP.toMillis(), TimeUnit.MILLISECONDS);
                } catch (TimeoutException blocked) {
                    moveClock(clock, clockStep, call.millis(), steps);
                }
            }
            if (reply == null) {
                reply = future.get((call.blocks() ? CALL_LIMIT : RETURNS_AT_ONCE).toMillis(), TimeUnit.MILLISECONDS);
            }
        } catch (TimeoutException blocked) {
            future.cancel(true);
            throw new AssertionError(call.blocks()
                ? call.text() + " was still blocked " + CALL_LIMIT.toSeconds() + " s after the clock moved"
                : call.text() + " blocked for more than " + RETURNS_AT_ONCE.toMillis() + " ms, but in its state the spec says it returns at once");
        } catch (ExecutionException e) {
            error = e.getCause();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
        long endNanos = System.nanoTime(), endMillis = System.currentTimeMillis();
        // In its state, the spec says this call returns at once. One that waits has blocked, even if it then returns
        // what the spec says, as a server whose MPL reads the real clock does when real time passes.
        if (!call.blocks() && Duration.ofNanos(endNanos - times[2]).compareTo(RETURNS_AT_ONCE) > 0) {
            throw new AssertionError(call.text() + " blocked for " + Duration.ofNanos(endNanos - times[2]).toMillis()
                + " ms, but in its state the spec says it returns at once");
        }
        return new Event<>(0, index, op, reply, error, times[2], endNanos, times[1], endMillis, times[0], clock.millis());
    }

    /**
     * Put an entry that expires in an hour, which a get must return, then move the clock two hours, after which a get
     * must miss. A server whose MPL reads its own clock fails one of the two.
     */
    static void followsTheTestClock(Mpl mpl, TestClock clock) {
        MaterialsCache cache = mpl.materialsCache(CmcStatefulTest.multiThreaded());
        long now = clock.millis() / 1000;
        cache.put("clock", "expires in an hour", now - 60, now + CmcStatefulTest.HOUR, 0, 0);
        // entry expires in an hour: succeeds
        if (cache.get("clock").isEmpty()) {
            throw new AssertionError("the cache missed an entry that expires in an hour by the test clock");
        }
        clock.advance(Duration.ofHours(2));
        // the clock moved past the entry's expiry: fails
        if (cache.get("clock").isPresent()) {
            throw new AssertionError("the cache returned an entry an hour after its expiry by the test clock");
        }
    }

    /** Move the clock and send a request that carries the new time. */
    static void moveClock(TestClock clock, MaterialsCache clockStep, long millis, List<ClockStep> steps) {
        clock.advance(Duration.ofMillis(millis));
        long sent = System.nanoTime();
        clockStep.get("clock step");
        steps.add(new ClockStep(0, sent, clock.millis()));
    }
}
