package aws.cryptography.mpl.testserver.tests;

import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheOp;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheReply;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheState;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Delete;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Get;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.GetOrFetch;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Inflight;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.LocalCmcModel;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Put;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Stored;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.StormTrackingCmcModel;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.UpdateUsage;
import aws.cryptography.mpl.testserver.tests.MaterialsCache.Entry;
import aws.cryptography.testserver.tests.Checker.Rule;
import aws.cryptography.testserver.tests.Driver.Event;
import java.util.ArrayList;
import java.util.List;

/**
 * The rules of {@link CmcStatefulTest}'s cache models, by name, for the dashboard's Stateful runs page.
 * Each call in a run's order matched one of them, and each call that broke a model broke one.
 * The page counts how often each rule matched, and shows the rules that no run reached.
 * Each rule names the spec rule that it checks, quoted as the model's duvet annotation quotes it,
 * or none where the model enforces a rule that the spec does not state.
 */
final class CmcRules {

    private CmcRules() {
    }

    private static final String CMC = "spec/framework/cryptographic-materials-cache.md";
    private static final String LOCAL = "spec/framework/local-cryptographic-materials-cache.md";
    private static final String STORM = "spec/framework/storm-tracking-cryptographic-materials-cache.md";

    private static final String TTL_QUOTE = "After a cache entry's TTL has elapsed,\n"
        + "we say that the entry is _TTL-expired_,\n"
        + "and a CMC MUST NOT return the entry to any caller.";
    private static final String CAPACITY_QUOTE = "The local CMC MUST NOT store more entries than this value,\n"
        + "except temporarily while performing a Put Cache Entry operation.";
    private static final String NOT_IN_FLIGHT_QUOTE = "- If the key's expiration _is_ [within the grace period](#within-grace-period),\n"
        + "  and the key _is not_ inflight\n"
        + "  GetCacheEntry MUST return NoSuchEntry and mark that key as inflight at the current time.";
    private static final String IN_INTERVAL_QUOTE = "- If the key's expiration _is_ [within the grace period](#within-grace-period),\n"
        + "  and the key _is_ inflight\n"
        + "  and the inflight time _is_ [within the grace interval](#within-grace-interval)\n"
        + "  GetCacheEntry MUST return the cache entry.";

    static final Rule PUT = Rule.allowed("put", "PutCacheEntry stores the entry",
        CMC + "#put-cache-entry", "The CMC MUST create a new cache entry for the specified cache ID.");
    static final Rule HIT = Rule.allowed("hit", "the latest put, before its TTL: hit",
        LOCAL + "#get-cache-entry", "The local CMC MUST NOT return any TTL-expired entry.");
    static final Rule MISS_NONE = Rule.allowed("miss-no-entry", "no entry put: miss", "", "");
    static final Rule MISS_EXPIRED = Rule.allowed("miss-expired", "past TTL: miss", CMC + "#time-to-live-ttl", TTL_QUOTE);
    static final Rule MISS_EVICTED = Rule.allowed("miss-evicted", "entry stored, may have been evicted: miss",
        LOCAL + "#entry-capacity", CAPACITY_QUOTE);
    static final Rule DELETE = Rule.allowed("delete", "DeleteCacheEntry removes the entry", "", "");
    static final Rule UPDATE = Rule.allowed("update", "UpdateUsageMetadata adds to the entry's usage",
        CMC + "#usage-metadata", "Updating usage metadata SHOULD be atomic.");
    static final Rule UPDATE_NONE = Rule.allowed("update-no-entry", "UpdateUsageMetadata with no entry: nothing changes", "", "");

    static final Rule BROKEN_NOT_LATEST = Rule.broken("broken-not-latest-put",
        "a hit returns an entry that was never put, or was replaced or removed", "", "");
    static final Rule BROKEN_TIMES = Rule.broken("broken-times", "a hit returns another Creation Time or Expiry Time",
        CMC + "#cache-entry", "A cache entry represents an entry in the cryptographic materials cache\n"
            + "and MUST have the following information.\n\n"
            + "- [Materials](#materials)\n"
            + "- [Creation Time](#creation-time)\n"
            + "- [Expiry Time](#expiry-time)\n"
            + "- [Usage Metadata](#usage-metadata)");
    static final Rule BROKEN_USAGE = Rule.broken("broken-usage", "a hit returns usage that is not the put's plus every update",
        CMC + "#put-cache-entry", "The cache entry MUST include all [usage metadata](#usage-metadata)\n"
            + "since this information can not be updated after the put operation.");
    static final Rule BROKEN_EXPIRED = Rule.broken("broken-expired", "a hit returns a TTL-expired entry",
        CMC + "#time-to-live-ttl", TTL_QUOTE);
    static final Rule BROKEN_CAPACITY = Rule.broken("broken-capacity", "hits return more entries than the entry capacity",
        LOCAL + "#entry-capacity", CAPACITY_QUOTE);
    static final Rule BROKEN_ERROR = Rule.broken("broken-error", "a call fails", "", "");

    static final Rule STORM_PUT = Rule.allowed("storm-put", "PutCacheEntry stores the entry and marks the key not in flight",
        STORM + "#putcacheentry", "PutCacheEntry MUST mark the key as not in flight.");
    static final Rule STORM_HIT = Rule.allowed("storm-hit", "before the grace period: hit",
        LOCAL + "#get-cache-entry", "The local CMC MUST NOT return any TTL-expired entry.");
    static final Rule STORM_HIT_IN_INTERVAL = Rule.allowed("storm-hit-in-interval",
        "within grace period, in flight, inside grace interval: hit", STORM + "#getcacheentry", IN_INTERVAL_QUOTE);
    static final Rule STORM_HIT_WAITED = Rule.allowed("storm-hit-waited", "waited for another caller's put: hit",
        STORM + "#getcacheentry", "- If the key _is_ inflight\n"
            + "  and the current time _is_ [within the grace interval](#within-grace-interval)\n"
            + "  GetCacheEntry MUST block until a [FanOut](#fanout) slot is available, or the key appears in the cache.");
    static final Rule STORM_MISS_NONE = Rule.allowed("storm-miss-no-entry", "no entry put: miss, key now in flight",
        STORM + "#in-flight", "Any time the storm tracking CMC returns NoSuchEntry from GetCacheEntry,\n"
            + "that key is said to be `in flight` until that same key is written with PutCacheEntry.");
    static final Rule STORM_MISS_NOT_IN_FLIGHT = Rule.allowed("storm-miss-not-in-flight",
        "within grace period, key not in flight: miss", STORM + "#getcacheentry", NOT_IN_FLIGHT_QUOTE);
    static final Rule STORM_MISS_INTERVAL_PASSED = Rule.allowed("storm-miss-interval-passed",
        "within grace period, in flight, grace interval passed: miss", STORM + "#getcacheentry",
        "- If the key's expiration _is_ [within the grace period](#within-grace-period),\n"
            + "  and the key _is_ inflight\n"
            + "  and the inflight time _is not_ [within the grace interval](#within-grace-interval)\n"
            + "  GetCacheEntry MUST return NoSuchEntry and update the key as inflight at the current time.");
    static final Rule STORM_MISS_OTHER = Rule.allowed("storm-miss-before-grace-period",
        "before the grace period, entry stored but evicted: miss", "", "");
    static final Rule STORM_ERROR = Rule.allowed("storm-in-flight-ttl", "in flight longer than the in-flight TTL: error",
        STORM + "#getcacheentry", "- If the key _is_ inflight\n"
            + "  and the time spent so far exceeds the [Inflight TTL](#inflight-ttl), the operation MUST fail.");
    static final Rule STORM_HIT_FAN_OUT_FULL = Rule.allowed("storm-hit-fan-out-full",
        "within grace period, fan-out full: hit", STORM + "#getcacheentry",
        "- If the number of things inflight is greater than or equal to the [FanOut](#fanout)\n"
            + "  GetCacheEntry MUST return the cache entry.");
    static final Rule STORM_MISS_NO_ENTRY_INTERVAL_PASSED = Rule.allowed("storm-miss-no-entry-interval-passed",
        "no entry, or an expired or evicted one, in flight, grace interval passed: miss, key in flight again",
        STORM + "#getcacheentry",
        "- If the key _is_ inflight\n"
            + "  and the current time _is not_ [within the grace interval](#within-grace-interval)\n"
            + "  GetCacheEntry MUST return NoSuchEntry and update the key as inflight at the current time.");
    static final Rule STORM_DELETE_CLEARS = Rule.allowed("storm-delete-clears-in-flight",
        "DeleteCacheEntry of a key in flight: key no longer in flight", "", "");
    static final Rule STORM_DELETE_KEEPS = Rule.allowed("storm-delete-keeps-in-flight",
        "DeleteCacheEntry of a key in flight: key stays in flight", "", "");
    static final Rule BROKEN_SECOND_FETCH = Rule.broken("broken-second-fetch",
        "inside grace interval, a second caller is told to fetch", STORM + "#getcacheentry", IN_INTERVAL_QUOTE);
    static final Rule BROKEN_MUST_FETCH = Rule.broken("broken-must-fetch",
        "within grace period, key not in flight or grace interval passed: hit", STORM + "#getcacheentry", NOT_IN_FLIGHT_QUOTE);

    static final Rule NO_CACHE_MISS = Rule.allowed("no-cache-miss", "a No cache: miss", "", "");
    static final Rule NO_CACHE_OTHER = Rule.allowed("no-cache-other", "a No cache: put, delete or update changes nothing", "", "");
    static final Rule BROKEN_NO_CACHE_HIT = Rule.broken("broken-no-cache-hit", "a No cache: hit", "", "");
    static final List<Rule> NO_CACHE_RULES = List.of(NO_CACHE_MISS, NO_CACHE_OTHER, BROKEN_NO_CACHE_HIT, BROKEN_ERROR);

    /** Every rule of {@code model}. */
    static List<Rule> rules(LocalCmcModel model) {
        List<Rule> rules = new ArrayList<>();
        if (model instanceof StormTrackingCmcModel) {
            rules.addAll(List.of(STORM_PUT, STORM_HIT, STORM_HIT_IN_INTERVAL, STORM_HIT_FAN_OUT_FULL, STORM_HIT_WAITED,
                STORM_MISS_NONE, STORM_MISS_NO_ENTRY_INTERVAL_PASSED,
                MISS_EXPIRED, STORM_MISS_NOT_IN_FLIGHT, STORM_MISS_INTERVAL_PASSED, STORM_MISS_OTHER, STORM_ERROR,
                DELETE, STORM_DELETE_CLEARS, STORM_DELETE_KEEPS, UPDATE, UPDATE_NONE,
                BROKEN_SECOND_FETCH, BROKEN_MUST_FETCH));
        } else {
            rules.addAll(List.of(PUT, HIT, MISS_NONE, MISS_EXPIRED, MISS_EVICTED, DELETE, UPDATE, UPDATE_NONE));
        }
        rules.addAll(List.of(BROKEN_NOT_LATEST, BROKEN_TIMES, BROKEN_USAGE, BROKEN_EXPIRED, BROKEN_CAPACITY, BROKEN_ERROR));
        return rules;
    }

    /**
     * The rule that {@code event} matched from {@code before} to {@code after},
     * or with {@code after} null, the rule its outcome breaks in {@code before}.
     * It asks the model's own checks, so it names the rule that the model applied.
     */
    static Rule rule(LocalCmcModel model, CacheState before, Event<CacheOp, CacheReply> event, CacheState after) {
        StormTrackingCmcModel storm = model instanceof StormTrackingCmcModel s ? s : null;
        if (event.error() != null) {
            return after != null && storm != null ? STORM_ERROR : BROKEN_ERROR;
        }
        String id = event.operation().identifier();
        Stored stored = before.entries().get(id);
        Inflight inflight = before.inflight().get(id);
        return switch (event.operation()) {
            case Put put -> storm != null ? STORM_PUT : PUT;
            case Delete delete -> storm == null || inflight == null ? DELETE
                : after.inflight().containsKey(id) ? STORM_DELETE_KEEPS : STORM_DELETE_CLEARS;
            case UpdateUsage update -> stored == null ? UPDATE_NONE : UPDATE;
            case GetOrFetch getOrFetch -> null;
            case Get get -> event.result().got().isPresent()
                ? hit(model, storm, before, stored, inflight, event.result().got().get(), event, after != null)
                : miss(model, storm, stored, inflight, event, after != null);
        };
    }

    private static Rule hit(LocalCmcModel model, StormTrackingCmcModel storm, CacheState before, Stored stored,
            Inflight inflight, Entry entry, Event<CacheOp, CacheReply> event, boolean allowed) {
        if (!allowed) {
            if (stored == null || !stored.put().equals(entry.put())) {
                return BROKEN_NOT_LATEST;
            }
            if (stored.creationTime() != entry.creationTime() || stored.expiryTime() != entry.expiryTime()) {
                return BROKEN_TIMES;
            }
            if (stored.messagesUsed() != entry.messagesUsed() || stored.bytesUsed() != entry.bytesUsed()) {
                return BROKEN_USAGE;
            }
            if (storm != null && storm.mustFetch(before, stored, inflight, event)) {
                return BROKEN_MUST_FETCH;
            }
            return model.isTtlExpired(stored, event) ? BROKEN_EXPIRED : BROKEN_CAPACITY;
        }
        if (storm == null) {
            return HIT;
        }
        if (event.startNanos() <= stored.putEndNanos()) {
            return STORM_HIT_WAITED;
        }
        if (!storm.isWithinGracePeriod(stored, event)) {
            return STORM_HIT;
        }
        return storm.isFanOutFull(before, event) ? STORM_HIT_FAN_OUT_FULL : STORM_HIT_IN_INTERVAL;
    }

    private static Rule miss(LocalCmcModel model, StormTrackingCmcModel storm, Stored stored, Inflight inflight,
            Event<CacheOp, CacheReply> event, boolean allowed) {
        if (!allowed) {
            return storm != null ? BROKEN_SECOND_FETCH : BROKEN_ERROR;
        }
        if (stored == null) {
            return storm == null ? MISS_NONE : inflight == null ? STORM_MISS_NONE : STORM_MISS_NO_ENTRY_INTERVAL_PASSED;
        }
        boolean expired = model.isTtlExpired(stored, event);
        if (storm == null) {
            return expired ? MISS_EXPIRED : MISS_EVICTED;
        }
        if (!expired && storm.isWithinGracePeriod(stored, event)) {
            return inflight == null ? STORM_MISS_NOT_IN_FLIGHT : STORM_MISS_INTERVAL_PASSED;
        }
        // The cache may not return an expired or evicted entry, so for a key in flight it has no entry,
        // and the spec requirement for a key in flight with no entry decides the get.
        if (inflight != null) {
            return STORM_MISS_NO_ENTRY_INTERVAL_PASSED;
        }
        return expired ? MISS_EXPIRED : STORM_MISS_OTHER;
    }

    /** The rule a No cache's call matched, or with {@code after} null, the rule it broke. */
    static Rule noCacheRule(Event<CacheOp, CacheReply> event, CacheState after) {
        if (event.error() != null) {
            return BROKEN_ERROR;
        }
        if (after == null) {
            return BROKEN_NO_CACHE_HIT;
        }
        return event.operation() instanceof Get ? NO_CACHE_MISS : NO_CACHE_OTHER;
    }
}
