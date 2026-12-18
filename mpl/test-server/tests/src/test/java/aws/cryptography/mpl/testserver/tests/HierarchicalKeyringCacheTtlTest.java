package aws.cryptography.mpl.testserver.tests;

import static aws.cryptography.mpl.testserver.tests.AwsKmsHierarchicalKeyringTest.BRANCH_KEY_ID;
import static aws.cryptography.mpl.testserver.tests.AwsKmsHierarchicalKeyringTest.KEY_STORE_REGION;
import static aws.cryptography.mpl.testserver.tests.AwsKmsHierarchicalKeyringTest.LOGICAL_KEY_STORE_NAME;
import static aws.cryptography.mpl.testserver.tests.AwsKmsHierarchicalKeyringTest.MISMATCHED_KMS_REGION;
import static aws.cryptography.mpl.testserver.tests.AwsKmsHierarchicalKeyringTest.keyStore;

import aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId;
import aws.cryptography.mpl.testserver.client.model.EncryptionMaterials;
import aws.cryptography.testserver.tests.TestClock;
import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.parallel.Isolated;

/**
 * Two hierarchical keyrings with different TTLs share one cache, and the test clock moves past the shorter TTL.
 *
 * <p>The long-TTL keyring fills the cache. The short-TTL keyring's key store can't reach KMS,
 * so its OnEncrypt and OnDecrypt succeed only when they use the cached branch key materials.
 * After the clock moves past the short TTL, the cache still holds the entry, because the long-TTL keyring set its expiry,
 * but the short-TTL keyring must treat it as expired.
 *
 * <p>Only servers that give their MPL the test clock run it ({@code test-clock}).
 * A server keeps one time for every test, so this class runs alone.
 */
@KeyringFeature({"hierarchical", "test-clock"})
@UsesRealKms
@Isolated("a language server keeps one time for every test, so no other test may send it a time")
public class HierarchicalKeyringCacheTtlTest implements KeyringTestDefaults {

    private static final int LONG_TTL_SECONDS = 600;
    private static final int SHORT_TTL_SECONDS = 60;
    private static final String PARTITION_ID = "cache-ttl-partition";

    @Override
    public AlgorithmSuiteId algorithmSuite() {
        return AlgorithmSuiteId.ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
    }

    @Override
    public Map<String, String> encryptionContext() {
        return Map.of("keyA", "valA");
    }

    @KeyringTest(name = "[hierarchical] a shared cache entry older than this keyring's TTL is expired {0}")
    void sharedCacheEntryOlderThanTtlIsExpired(Mpl mpl, TestClock clock) {
        String cacheId = mpl.sharedCache(100);
        Keyring longTtl = mpl.hierarchicalKeyring()
            .keyStoreId(keyStore(mpl, KEY_STORE_REGION, LOGICAL_KEY_STORE_NAME))
            .branchKeyId(BRANCH_KEY_ID)
            .ttlSeconds(LONG_TTL_SECONDS)
            .cacheId(cacheId)
            .partitionId(PARTITION_ID)
            .create();
        Keyring shortTtlWithoutKms = mpl.hierarchicalKeyring()
            .keyStoreId(keyStore(mpl, MISMATCHED_KMS_REGION, LOGICAL_KEY_STORE_NAME))
            .branchKeyId(BRANCH_KEY_ID)
            .ttlSeconds(SHORT_TTL_SECONDS)
            .cacheId(cacheId)
            .partitionId(PARTITION_ID)
            .create();
        EncryptionMaterials encrypted = longTtl.onEncrypt(mpl.newEncryptionMaterials());
        longTtl.onDecrypt(mpl.newDecryptionMaterials(), encrypted.getEncryptedDataKeys());

        //= spec/framework/aws-kms/aws-kms-hierarchical-keyring.md#onencrypt
        //= type=test
        //# If a cache entry is found and the entry's TTL has not expired, the hierarchical keyring MUST use those branch key materials for key wrapping.
        //
        //= spec/framework/aws-kms/aws-kms-hierarchical-keyring.md#ondecrypt
        //= type=test
        //# If a cache entry is found and the entry's TTL has not expired, the hierarchical keyring MUST use those branch key materials for key unwrapping.
        // cache entry is found and the entry's TTL has not expired: succeeds
        shortTtlWithoutKms.onEncrypt(mpl.newEncryptionMaterials());
        shortTtlWithoutKms.onDecrypt(mpl.newDecryptionMaterials(), encrypted.getEncryptedDataKeys());

        clock.advance(Duration.ofSeconds(2 * SHORT_TTL_SECONDS));

        //= spec/framework/aws-kms/aws-kms-hierarchical-keyring.md#onencrypt
        //= type=test
        //# There MUST be a check (cacheEntryWithinLimits) to make sure that for the cache entry found, who's TTL has NOT expired,
        //# `time.now() - cacheEntryCreationTime <= ttlSeconds` is true and
        //# valid for TTL of the Hierarchical Keyring getting the cache entry.
        //# If this is NOT true, then we MUST treat the cache entry as expired.
        //
        //= spec/framework/aws-kms/aws-kms-hierarchical-keyring.md#ondecrypt
        //= type=test
        //# There MUST be a check (cacheEntryWithinLimits) to make sure that for the cache entry found, who's TTL has NOT expired,
        //# `time.now() - cacheEntryCreationTime <= ttlSeconds` is true and
        //# valid for TTL of the Hierarchical Keyring getting the cache entry.
        //# If this is NOT true, then we MUST treat the cache entry as expired.
        // `time.now() - cacheEntryCreationTime <= ttlSeconds` is true: succeeds
        longTtl.onEncrypt(mpl.newEncryptionMaterials());
        longTtl.onDecrypt(mpl.newDecryptionMaterials(), encrypted.getEncryptedDataKeys());

        // `time.now() - cacheEntryCreationTime <= ttlSeconds` is NOT true: fails
        shortTtlWithoutKms.onEncryptFails(mpl.newEncryptionMaterials());
        shortTtlWithoutKms.onDecryptFails(mpl.newDecryptionMaterials(), encrypted.getEncryptedDataKeys());
    }
}
