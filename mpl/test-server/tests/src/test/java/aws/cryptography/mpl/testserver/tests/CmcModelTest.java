package aws.cryptography.mpl.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.mpl.testserver.client.model.MPLClientError;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheOp;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheReply;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Delete;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Get;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.LocalCmcModel;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.NoCacheModel;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Put;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.StormTrackingCmcModel;
import aws.cryptography.mpl.testserver.tests.MaterialsCache.Entry;
import aws.cryptography.testserver.tests.Checker;
import aws.cryptography.testserver.tests.Checker.Model;
import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Driver.History;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;

/**
 * The cache models of {@link CmcStatefulTest}, with no server.
 *
 * <p>The models decide whether a server passes, so each test here gives a model a short history
 * that breaks one rule and a close one that does not, and checks that only the first is rejected.
 * Each call is its own wave, so the history has one order. Times are by the test clock, in milliseconds.
 */
class CmcModelTest {

    static final long NOW = 1_800_000_000_000L;
    static final long EXPIRY = NOW / 1000 + 3600;

    @Test
    void localCmcRejectsAHitAfterADelete() {
        LocalCmcModel model = new LocalCmcModel(2, true);
        assertTrue(passes(model, call(put("a", "p1")), call(new Get("a"), hit("p1"))));
        assertFalse(passes(model, call(put("a", "p1")), call(new Delete("a")), call(new Get("a"), hit("p1"))));
    }

    @Test
    void localCmcRejectsAHitOnAReplacedPut() {
        LocalCmcModel model = new LocalCmcModel(2, true);
        assertTrue(passes(model, call(put("a", "p1")), call(put("a", "p2")), call(new Get("a"), hit("p2"))));
        assertFalse(passes(model, call(put("a", "p1")), call(put("a", "p2")), call(new Get("a"), hit("p1"))));
    }

    @Test
    void localCmcRejectsMoreHitsThanItsEntryCapacity() {
        LocalCmcModel model = new LocalCmcModel(2, true);
        assertTrue(passes(model, call(put("a", "p1")), call(put("b", "p2")),
            call(new Get("a"), hit("p1")), call(new Get("b"), hit("p2"))));
        // After "c" is put, the cache holds "c" and at most one other entry.
        assertFalse(passes(model, call(put("a", "p1")), call(put("b", "p2")), call(put("c", "p3")),
            call(new Get("a"), hit("p1")), call(new Get("b"), hit("p2"))));
    }

    @Test
    void stormTrackingRejectsASecondMissInsideTheGraceInterval() {
        StormTrackingCmcModel model = new StormTrackingCmcModel(2, true, 60_000, 2_000, 20, 10_000);
        assertTrue(passes(model, call(new Get("a"), MISS), call(new Get("a"), MISS).at(NOW + 2_000)));
        assertFalse(passes(model, call(new Get("a"), MISS), call(new Get("a"), MISS).at(NOW + 1_999)));
    }

    @Test
    void stormTrackingRejectsAGetThatFailsBeforeItBlockedForTheInFlightTtl() {
        StormTrackingCmcModel model = new StormTrackingCmcModel(2, true, 60_000, 2_000, 20, 10_000);
        MPLClientError throttled = MPLClientError.builder().message("in-flight TTL exceeded").kind("Throttling").build();
        assertTrue(passes(model, call(new Get("a"), MISS), call(new Get("a"), throttled).at(NOW, NOW + 10_000)));
        // A key whose fetch was abandoned long ago: the get fails at once, without blocking.
        assertFalse(passes(model, call(new Get("a"), MISS), call(new Get("a"), throttled).at(NOW + 11_000)));
    }

    @Test
    void noCacheRejectsAHit() {
        NoCacheModel model = new NoCacheModel();
        assertTrue(passes(model, call(put("a", "p1")), call(new Get("a"), MISS)));
        assertFalse(passes(model, call(put("a", "p1")), call(new Get("a"), hit("p1"))));
    }

    // -----------------------------------------------------------------------
    // Histories
    // -----------------------------------------------------------------------

    static final CacheReply MISS = CacheReply.got(Optional.empty());

    static Put put(String identifier, String put) {
        return new Put(identifier, put, NOW / 1000, EXPIRY, 0, 0);
    }

    static CacheReply hit(String put) {
        return CacheReply.got(Optional.of(new Entry(put, NOW / 1000, EXPIRY, 0, 0)));
    }

    /** A call made at {@link #NOW} by the test clock, that returned {@code reply} or threw {@code error}. */
    record Call(CacheOp op, CacheReply reply, Throwable error, long clockMillis, long clockEndMillis) {
        Call at(long clockMillis) {
            return at(clockMillis, clockMillis);
        }

        Call at(long clockMillis, long clockEndMillis) {
            return new Call(op, reply, error, clockMillis, clockEndMillis);
        }
    }

    static Call call(CacheOp op) {
        return new Call(op, CacheReply.NONE, null, NOW, NOW);
    }

    static Call call(CacheOp op, CacheReply reply) {
        return new Call(op, reply, null, NOW, NOW);
    }

    static Call call(CacheOp op, Throwable error) {
        return new Call(op, null, error, NOW, NOW);
    }

    /** Whether {@code model} accepts the calls, made one after another. */
    static boolean passes(Model<CmcStatefulTest.CacheState, CacheOp, CacheReply> model, Call... calls) {
        List<List<Event<CacheOp, CacheReply>>> waves = new ArrayList<>();
        for (int i = 0; i < calls.length; i++) {
            Call c = calls[i];
            long start = 10L * i;
            waves.add(List.of(new Event<>(i, 0, c.op(), c.reply(), c.error(), start, start + 1, start, start + 1,
                c.clockMillis(), c.clockEndMillis())));
        }
        return Checker.check(model, new History<>(0, false, waves)).passed();
    }
}
