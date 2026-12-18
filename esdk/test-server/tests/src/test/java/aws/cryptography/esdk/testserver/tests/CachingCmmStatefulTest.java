package aws.cryptography.esdk.testserver.tests;

import aws.cryptography.esdk.testserver.client.model.EncryptInput;
import aws.cryptography.testserver.tests.Checker;
import aws.cryptography.testserver.tests.Checker.Model;
import aws.cryptography.testserver.tests.Checker.Rule;
import aws.cryptography.testserver.tests.Driver;
import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Driver.History;
import aws.cryptography.testserver.tests.FeatureDeclarations;
import aws.cryptography.testserver.tests.FeatureGate;
import aws.cryptography.testserver.tests.LanguageServerRegistry;
import aws.cryptography.testserver.tests.LanguageServerTarget;
import aws.cryptography.testserver.tests.TestClock;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.TestInfo;
import org.junit.jupiter.api.parallel.Isolated;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * Caching CMMs that share one materials cache on a server, checked under parallel encrypts against a one-thread model.
 *
 * <p>Three clients share a cache by name: two under one partition ID and one under another.
 * Each wave sends seeded random encrypts from the three clients at once.
 * The test sees which data key each message used from the encrypted data keys in its header:
 * the same encrypted data keys mean the same cached data key.
 * {@link Checker} then looks for a one-at-a-time order of the encrypts that {@link CachingCmmModel} accepts.
 * A new data key is always allowed. A reused one must come from the same partition, be younger than the TTL,
 * and stay within the limits on messages and bytes.
 * The test runs its encrypts one at a time first, then in parallel; a failure only in the parallel run
 * is a {@code CONCURRENCY BUG}.
 *
 * <p>A server keeps one time for every test, so this class runs alone.
 */
@Isolated("a language server keeps one time for every test, so no other test may send it a time")
class CachingCmmStatefulTest {

    private static final Set<String> FEATURES = Set.of("raw-aes", "caching", "caching-stateful");

    private static final int TTL_SECONDS = 60;
    private static final long LIMIT_MESSAGES = 4;
    private static final long LIMIT_BYTES = 400;
    private static final int WAVES = 8;
    /** How far a moving clock moves between waves: a data key outlives two moves and not three. */
    private static final Duration CLOCK_STEP = Duration.ofSeconds(25);

    /** The clients and their partition IDs. */
    private static final List<String> CLIENTS = List.of("first", "second", "other");
    private static final Map<String, String> PARTITIONS = Map.of(
        "first", "shared-partition",
        "second", "shared-partition",
        "other", "other-partition");

    static List<LanguageServerTarget> targets() {
        return LanguageServerRegistry.shared().targets();
    }

    @ParameterizedTest(name = "[caching-stateful] caching CMMs that share a cache reuse a data key only within its limits {0}")
    @MethodSource("targets")
    void sharedCacheReusesDataKeysWithinLimits(LanguageServerTarget target, TestInfo test) {
        FeatureGate.require(FEATURES, target);
        check(target, test, false);
    }

    @ParameterizedTest(name = "[caching-stateful] caching CMMs stop reusing a data key after its TTL as time moves {0}")
    @MethodSource("targets")
    void sharedCacheStopsReusingDataKeysAfterTtl(LanguageServerTarget target, TestInfo test) {
        FeatureGate.require(union(FEATURES, "test-clock"), target);
        check(target, test, true);
    }

    private static void check(LanguageServerTarget target, TestInfo test, boolean movingClock) {
        TestClock clock = TestClock.start();
        try (TestClock.Binding binding = clock.bind()) {
            Driver driver = Driver.forTest(test.getTestMethod().orElseThrow(), clock, target);
            boolean followsClock = FeatureDeclarations.shared().isSupported(
                target.language(), target.majorVersion(), target.repo(), "test-clock");
            reusesADataKey(target);
            Checker.assertOneAtATimeThenParallel(driver,
                () -> clients(target),
                (run, clients) -> Checker.check(new CachingCmmModel(followsClock),
                    encrypts(run, target, clients, movingClock)));
        }
    }

    /**
     * Check that a second encrypt by one client reuses the first one's data key.
     * The model allows a new data key every time, so a caching CMM that never caches would pass it while checking nothing.
     */
    private static void reusesADataKey(LanguageServerTarget target) {
        String client = clients(target).get("first");
        String first = dataKeyOf(target, client, 10);
        //= spec/framework/caching-cmm.md#get-encryption-materials
        //= type=test
        //# If a cache entry is found, the caching CMM MUST return the encryption materials retrieved.
        // a cache entry is found: succeeds
        String second = dataKeyOf(target, client, 10);
        if (!first.equals(second)) {
            throw new AssertionError("a second encrypt within the limits used a new data key, so the cache never hit");
        }
    }

    /** One client per name in {@link #CLIENTS}, all on one new shared cache. */
    private static Map<String, String> clients(LanguageServerTarget target) {
        String cacheName = "stateful-" + UUID.randomUUID();
        Map<String, String> ids = new HashMap<>();
        for (String client : CLIENTS) {
            ids.put(client, EsdkOps.createClient(target.endpoint(), EsdkClientConfigs.rawAesSharedCaching(
                cacheName, PARTITIONS.get(client), TTL_SECONDS, LIMIT_MESSAGES, LIMIT_BYTES)));
        }
        return ids;
    }

    /** An encrypt of {@code length} plaintext bytes by {@code client}. */
    record Encrypt(String client, String partition, int length) {
    }

    private static History<Encrypt, String> encrypts(Driver driver, LanguageServerTarget target,
            Map<String, String> clients, boolean movingClock) {
        Driver.Plan<Encrypt> plan = (wave, calls, random) -> {
            List<Encrypt> encrypts = new ArrayList<>();
            for (int call = 0; call < calls; call++) {
                String client = CLIENTS.get(random.nextInt(CLIENTS.size()));
                encrypts.add(new Encrypt(client, PARTITIONS.get(client), random.nextInt(150)));
            }
            return encrypts;
        };
        return driver.run(WAVES, plan, op -> dataKeyOf(target, clients.get(op.client()), op.length()),
            wave -> {
                if (movingClock) {
                    driver.clock().advance(CLOCK_STEP);
                }
            });
    }

    /**
     * Encrypt with the client, once: a dropped connection is an error, not a retry.
     *
     * @return the message's encrypted data keys, as hex, which name the data key it used
     */
    private static String dataKeyOf(LanguageServerTarget target, String clientId, int length) {
        EncryptInput request = EncryptInput.builder()
            .clientId(clientId)
            .plaintext(ByteBuffer.wrap(new byte[length]))
            .build();
        byte[] ciphertext = EsdkOps.toArray(TestServerClients.forEndpoint(target.endpoint())
            .encrypt(request).getCiphertext());
        EsdkMessage message = EsdkMessage.parse(ciphertext);
        return HexFormat.of().formatHex(
            Arrays.copyOfRange(message.bytes, message.edkCountOffset, message.contentTypeOffset));
    }

    private static Set<String> union(Set<String> features, String feature) {
        Set<String> all = new java.util.HashSet<>(features);
        all.add(feature);
        return all;
    }

    /** How one data key has been used: by which partition, how much, and when first. */
    record KeyUse(String partition, long messages, long bytes, long firstLatestMillis) {
    }

    /**
     * The caching CMM's rules for reusing a data key, from caching-cmm.md.
     * The state is each data key the run has seen, with its use so far.
     */
    static final class CachingCmmModel implements Model<Map<String, KeyUse>, Encrypt, String> {

        /** Whether the server's cache reads the test clock, so each encrypt happened at its wave's clock time. */
        private final boolean followsClock;

        CachingCmmModel(boolean followsClock) {
            this.followsClock = followsClock;
        }

        @Override
        public Map<String, KeyUse> initial() {
            return Map.of();
        }

        @Override
        public List<Map<String, KeyUse>> next(Map<String, KeyUse> keys, Event<Encrypt, String> event) {
            if (event.error() != null) {
                return List.of();
            }
            Encrypt encrypt = event.operation();
            KeyUse use = keys.get(event.result());
            Map<String, KeyUse> after = new HashMap<>(keys);
            if (use == null) {
                // a new data key: succeeds
                after.put(event.result(), new KeyUse(encrypt.partition(), 1, encrypt.length(),
                    event.latestMillis(followsClock)));
                return List.of(Map.copyOf(after));
            }
            if (!isSamePartition(use, encrypt) || isPastTtl(use, event) || !isWithinLimits(use, encrypt)) {
                return List.of();
            }
            after.put(event.result(), new KeyUse(use.partition(), use.messages() + 1, use.bytes() + encrypt.length(),
                use.firstLatestMillis()));
            return List.of(Map.copyOf(after));
        }

        // The rules by name, for the dashboard's Stateful runs page. Each quotes the duvet annotation of its check below.
        static final Rule NEW_KEY = Rule.allowed("new-data-key", "a new data key", "", "");
        static final Rule REUSE = Rule.allowed("reuse", "same partition, within TTL and limits: reuses the data key",
            "spec/framework/caching-cmm.md#usage-stats",
            "When the caching CMM obtains encryption materials from the cryptographic materials cache,\n"
                + "the caching CMM MUST update the usage stats for the cache entry retrieved.");
        static final Rule BROKEN_PARTITION = Rule.broken("broken-partition",
            "another partition's data key is reused", "spec/framework/caching-cmm.md#underlying-cryptographic-materials-cache",
            "Multiple caching CMMs MAY share the same cryptographic materials cache,\n"
                + "but by default MUST NOT use each other's cache entries.");
        static final Rule BROKEN_TTL = Rule.broken("broken-ttl", "a data key is reused after its TTL",
            "spec/framework/caching-cmm.md#cache-limit-ttl", "The Caching CMM MUST set a time-to-live (TTL) for data keys in the CMC.");
        static final Rule BROKEN_LIMITS = Rule.broken("broken-limits", "a data key is reused past its message or byte limit",
            REUSE.target(), REUSE.quote());
        static final Rule BROKEN_ERROR = Rule.broken("broken-error", "an encrypt fails", "", "");

        @Override
        public List<Rule> rules() {
            return List.of(NEW_KEY, REUSE, BROKEN_PARTITION, BROKEN_TTL, BROKEN_LIMITS, BROKEN_ERROR);
        }

        @Override
        public Rule rule(Map<String, KeyUse> keys, Event<Encrypt, String> event, Map<String, KeyUse> after) {
            if (event.error() != null) {
                return BROKEN_ERROR;
            }
            KeyUse use = keys.get(event.result());
            if (use == null) {
                return NEW_KEY;
            }
            if (after != null) {
                return REUSE;
            }
            return !isSamePartition(use, event.operation()) ? BROKEN_PARTITION
                : isPastTtl(use, event) ? BROKEN_TTL : BROKEN_LIMITS;
        }

        boolean isSamePartition(KeyUse use, Encrypt encrypt) {
            //= spec/framework/caching-cmm.md#underlying-cryptographic-materials-cache
            //= type=test
            //# Multiple caching CMMs MAY share the same cryptographic materials cache,
            //# but by default MUST NOT use each other's cache entries.
            // a caching CMM with another partition ID uses the cache entry: fails
            return use.partition().equals(encrypt.partition());
        }

        boolean isPastTtl(KeyUse use, Event<Encrypt, String> event) {
            //= spec/framework/caching-cmm.md#cache-limit-ttl
            //= type=test
            //# The Caching CMM MUST set a time-to-live (TTL) for data keys in the CMC.
            long slack = followsClock ? 0 : 2_000;
            // the data key is used after its time-to-live: fails
            return event.earliestMillis(followsClock) > use.firstLatestMillis() + TTL_SECONDS * 1000L + slack;
        }

        /** Whether the usage stats, one more message of this length, stay within the limits. */
        boolean isWithinLimits(KeyUse use, Encrypt encrypt) {
            //= spec/framework/caching-cmm.md#usage-stats
            //= type=test
            //# When the caching CMM obtains encryption materials from the cryptographic materials cache,
            //# the caching CMM MUST update the usage stats for the cache entry retrieved.
            // more messages or bytes than the limits: fails
            return use.messages() + 1 <= LIMIT_MESSAGES && use.bytes() + encrypt.length() <= LIMIT_BYTES;
        }
    }
}
