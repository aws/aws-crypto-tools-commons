package aws.cryptography.mpl.testserver.tests;

import static aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId.ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY;
import static aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId.ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
import static aws.cryptography.mpl.testserver.client.model.CommitmentPolicy.ESDK_FORBID_ENCRYPT_ALLOW_DECRYPT;
import static aws.cryptography.mpl.testserver.client.model.CommitmentPolicy.ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT;
import static aws.cryptography.mpl.testserver.tests.Materials.bytes;
import static aws.cryptography.mpl.testserver.tests.Materials.edk;
import static aws.cryptography.mpl.testserver.tests.MplErrors.INVALID_CONFIGURATION_ERROR;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.mpl.testserver.client.model.AesWrappingAlg;
import aws.cryptography.mpl.testserver.client.model.EncryptedDataKey;
import aws.cryptography.mpl.testserver.client.model.GetEncryptionMaterialsOutput;
import aws.cryptography.testserver.tests.ExpectedError;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Tests for the Caching CMM in caching-cmm.md.
 *
 * <p>The test server cannot count the calls a Caching CMM makes to its underlying CMM.
 * So a test sees a cache hit in one of two ways.
 * On encrypt, a hit returns the same plaintext data key again, and a miss returns a new one.
 * On decrypt, the test uses a second Caching CMM that shares the cache and partition ID,
 * over a keyring whose wrapping key can't decrypt the encrypted data keys.
 * Its DecryptMaterials succeeds only on a hit.
 * {@link Mpl#cacheHasEntry} reads the cache by the identifier that Appendix A gives.
 */
@KeyringFeature({"raw-aes", "caching-cmm"})
public class CachingCmmTest {

    private static final long TTL_SECONDS = 60;

    /** A committing suite with key derivation, so its materials are cached. */
    private static final byte[] SUITE_ID_BYTES = {0x04, 0x78};

    private static final Map<String, String> ENCRYPTION_CONTEXT = Map.of("a", "b");

    /** The error when an encrypted data key does not decrypt with the keyring's wrapping key. */
    private static final ExpectedError DATA_KEY_NOT_DECRYPTED_ERROR = ExpectedError.builder()
        .kind("Cryptographic")
        .build();

    /** The error when the reproduced encryption context does not match the message's. */
    private static final ExpectedError ENCRYPTION_CONTEXT_MISMATCH_ERROR = ExpectedError.builder()
        .kind("EncryptionContextMismatch")
        .build();

    // -----------------------------------------------------------------------
    // Initialization
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[caching-cmm] the cache and TTL must be provided {0}")
    void cacheAndTtlMustBeProvided(Mpl mpl) {
        //= spec/framework/caching-cmm.md#initialization
        //= type=test
        //# On caching CMM initialization,
        //# the caller MUST provide the following values:

        // Underlying Cryptographic Materials Cache and Cache Limit TTL provided: succeeds
        mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create();

        // Underlying Cryptographic Materials Cache not provided: fails
        mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .createFailsWith(INVALID_CONFIGURATION_ERROR);

        // Cache Limit TTL not provided: fails
        mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    @KeyringTest(name = "[caching-cmm] one of a CMM and a keyring must be provided {0}")
    void oneOfCmmAndKeyringMustBeProvided(Mpl mpl) {
        //= spec/framework/caching-cmm.md#initialization
        //= type=test
        //# Additionally, the caller MUST provide one of the following values:

        // Underlying Cryptographic Materials Manager provided: succeeds
        Cmm cmm = mpl.cachingCmm()
            .underlyingCmm(mpl.defaultCmm())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create();
        cmm.getEncryptionMaterials(ENCRYPTION_CONTEXT, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT, null);

        // neither provided: fails
        mpl.cachingCmm()
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .createFailsWith(INVALID_CONFIGURATION_ERROR);

        // both provided: fails
        mpl.cachingCmm()
            .underlyingCmm(mpl.defaultCmm())
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    @KeyringTest(name = "[caching-cmm] a keyring gets a default CMM {0}", pairs = true)
    void keyringGetsDefaultCmm(Mpl encryptingMpl, Mpl decryptingMpl) {
        //= spec/framework/caching-cmm.md#initialization
        //= type=test
        //# If the caller provides a keyring,
        //# then the caching CMM MUST set its underlying CMM
        //# to a [default CMM](default-cmm.md) initialized with the keyring.

        // keyring provided: succeeds
        Cmm cmm = encryptingMpl.cachingCmm()
            .keyring(encryptingMpl.cmmKeyring())
            .cacheId(encryptingMpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create();
        GetEncryptionMaterialsOutput encrypted =
            cmm.getEncryptionMaterials(ENCRYPTION_CONTEXT, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT, null);

        // The materials are those of a default CMM over the keyring, so a default CMM decrypts them.
        assertArrayEquals(bytes(encrypted.getPlaintextDataKey()), bytes(decryptingMpl.defaultCmm()
            .decryptMaterials(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .getPlaintextDataKey()));
    }

    @KeyringTest(name = "[caching-cmm] the TTL must be greater than zero {0}")
    void ttlMustBeGreaterThanZero(Mpl mpl) {
        //= spec/framework/caching-cmm.md#cache-limit-ttl
        //= type=test
        //# This value must be greater than zero.

        // greater than zero: succeeds
        mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(1)
            .create();

        // zero: fails
        mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(0)
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    @KeyringTest(name = "[caching-cmm] limit messages must be from 1 to 2^32 {0}")
    void limitMessagesMustBeInRange(Mpl mpl) {
        // 1 and 2^32: succeeds
        for (long limit : new long[] {1, 1L << 32}) {
            mpl.cachingCmm()
                .keyring(mpl.cmmKeyring())
                .cacheId(mpl.sharedCache(10))
                .cacheLimitTtlSeconds(TTL_SECONDS)
                .limitMessages(limit)
                .create();
        }

        // 0 and 2^32 + 1: fails
        for (long limit : new long[] {0, (1L << 32) + 1}) {
            mpl.cachingCmm()
                .keyring(mpl.cmmKeyring())
                .cacheId(mpl.sharedCache(10))
                .cacheLimitTtlSeconds(TTL_SECONDS)
                .limitMessages(limit)
                .createFailsWith(INVALID_CONFIGURATION_ERROR);
        }
    }

    // -----------------------------------------------------------------------
    // Partition ID
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[caching-cmm] a default partition ID identifies one caching CMM {0}")
    void defaultPartitionIdIsUnique(Mpl mpl) {
        //= spec/framework/caching-cmm.md#partition-id
        //= type=test
        //# If this parameter is not set, the caching CMM MUST set a partition ID
        //# that uniquely identifies the respective caching CMM.
        String cacheId = mpl.sharedCache(10);

        // same partition ID set: succeeds
        byte[] first = dataKey(mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create());
        byte[] second = dataKey(mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create());
        assertArrayEquals(first, second, "caching CMMs with one partition ID share cache entries");

        // not set: fails
        byte[] third = dataKey(mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create());
        byte[] fourth = dataKey(mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create());
        assertFalse(java.util.Arrays.equals(first, third), "a default partition ID differs from \"partition\"");
        assertFalse(java.util.Arrays.equals(third, fourth), "two default partition IDs differ");
    }

    // -----------------------------------------------------------------------
    // Get Encryption Materials
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[caching-cmm] encryption materials come from the cache {0}")
    void encryptionMaterialsComeFromTheCache(Mpl mpl) {
        //= spec/framework/caching-cmm.md#get-encryption-materials
        //= type=test
        //# If a cache entry is found, the caching CMM MUST return the encryption materials retrieved.
        //
        //= spec/framework/caching-cmm.md#get-encryption-materials
        //= type=test
        //# If the [algorithm suite](algorithm-suites.md) requested does not contain an [Identity KDF](algorithm-suites.md#identity-kdf),
        //# the caching CMM MUST add the encryption materials obtained from the underlying CMM into the underlying CMC.
        //
        //= spec/framework/caching-cmm.md#get-encryption-materials
        //= type=test
        //# If a cache entry is not found or the cache entry is expired, the caching CMM MUST then attempt to obtain the encryption materials
        //# by making a call to the underlying CMM's [Get Encryption Materials](cmm-interface.md#get-encryption-materials).
        String cacheId = mpl.sharedCache(10);
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create();

        // cache entry not found: succeeds
        GetEncryptionMaterialsOutput first = cmm.getEncryptionMaterials(
            cmm.getEncryptionMaterialsRequest(ENCRYPTION_CONTEXT, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .algorithmSuiteId(ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY)
                .maxPlaintextLength(1L));

        // cache entry found: succeeds
        Cmm otherKeyCmm = mpl.cachingCmm()
            .keyring(otherKeyKeyring(mpl))
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create();
        GetEncryptionMaterialsOutput second = otherKeyCmm.getEncryptionMaterials(
            otherKeyCmm.getEncryptionMaterialsRequest(ENCRYPTION_CONTEXT, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .algorithmSuiteId(ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY)
                .maxPlaintextLength(1L));
        assertArrayEquals(bytes(first.getPlaintextDataKey()), bytes(second.getPlaintextDataKey()));
        assertEquals(first.getEncryptedDataKeys(), second.getEncryptedDataKeys());

        // cache entry expired: succeeds
        Cmm expiringCmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(1)
            .create();
        byte[] beforeExpiry = dataKey(expiringCmm);
        sleepSeconds(2);
        assertFalse(java.util.Arrays.equals(beforeExpiry, dataKey(expiringCmm)),
            "an expired entry's data key is not used");
    }

    @KeyringTest(name = "[caching-cmm] encryption with an Identity KDF suite bypasses the cache {0}")
    void identityKdfEncryptionBypassesTheCache(Mpl mpl) {
        //= spec/framework/caching-cmm.md#get-encryption-materials
        //= type=test
        //# If the [algorithm suite](algorithm-suites.md) requested contains a [Identity KDF](algorithm-suites.md#identity-kdf),
        //# the caching CMM MUST obtain the encryption materials by making a call to the underlying CMM's [Get Encryption Materials](cmm-interface.md#get-encryption-materials) function.
        //
        //= spec/framework/caching-cmm.md#get-encryption-materials
        //= type=test
        //# If the [algorithm suite](algorithm-suites.md) requested contains an Identity KDF,
        //# the caching CMM MUST NOT store the encryption materials in the underlying CMC.
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create();

        // algorithm suite requested does not contain an Identity KDF: succeeds
        assertArrayEquals(
            dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 1L),
            dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 1L));

        // algorithm suite requested contains an Identity KDF: succeeds
        assertFalse(java.util.Arrays.equals(
            dataKey(cmm, ALG_AES_256_GCM_IV12_TAG16_NO_KDF, 1L),
            dataKey(cmm, ALG_AES_256_GCM_IV12_TAG16_NO_KDF, 1L)));
    }

    @KeyringTest(name = "[caching-cmm] encryption of unknown or too long length bypasses the cache {0}")
    void unknownOrTooLongLengthBypassesTheCache(Mpl mpl) {
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .limitBytes(10)
            .create();

        // unknown length: not cached
        assertFalse(java.util.Arrays.equals(
            dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, null),
            dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, null)));

        // longer than limit bytes: not cached
        assertFalse(java.util.Arrays.equals(
            dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 11L),
            dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 11L)));
    }

    @KeyringTest(name = "[caching-cmm] materials for other required keys are not reused {0}")
    void materialsForOtherRequiredKeysAreNotReused(Mpl mpl) {
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create();
        Map<String, String> encryptionContext = Map.of("tenant", "a");

        // same required keys: reused
        GetEncryptionMaterialsOutput required = cmm.getEncryptionMaterials(
            cmm.getEncryptionMaterialsRequest(encryptionContext, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .requiredEncryptionContextKeys(List.of("tenant"))
                .maxPlaintextLength(1L));
        GetEncryptionMaterialsOutput requiredAgain = cmm.getEncryptionMaterials(
            cmm.getEncryptionMaterialsRequest(encryptionContext, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .requiredEncryptionContextKeys(List.of("tenant"))
                .maxPlaintextLength(1L));
        assertArrayEquals(bytes(required.getPlaintextDataKey()), bytes(requiredAgain.getPlaintextDataKey()));

        // other required keys: not reused
        GetEncryptionMaterialsOutput plain = cmm.getEncryptionMaterials(
            cmm.getEncryptionMaterialsRequest(encryptionContext, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .maxPlaintextLength(1L));
        assertFalse(java.util.Arrays.equals(bytes(required.getPlaintextDataKey()), bytes(plain.getPlaintextDataKey())));
    }

    // -----------------------------------------------------------------------
    // Usage stats and limits
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[caching-cmm] encryption materials are reused up to the message limit {0}")
    void reusedUpToTheMessageLimit(Mpl mpl) {
        //= spec/framework/caching-cmm.md#usage-stats
        //= type=test
        //# When the caching CMM stores encryption materials into the cryptographic materials cache,
        //# the caching CMM MUST set the initial usage stats for the cache entry.
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .limitMessages(2)
            .create();

        // second message: reused
        byte[] first = dataKey(cmm);
        assertArrayEquals(first, dataKey(cmm));

        // third message, past limit messages 2: not reused
        assertFalse(java.util.Arrays.equals(first, dataKey(cmm)));
    }

    @KeyringTest(name = "[caching-cmm] encryption materials are reused up to the byte limit {0}")
    void reusedUpToTheByteLimit(Mpl mpl) {
        //= spec/framework/caching-cmm.md#usage-stats
        //= type=test
        //# When the caching CMM obtains encryption materials from the cryptographic materials cache,
        //# the caching CMM MUST update the usage stats for the cache entry retrieved.
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .limitBytes(10)
            .create();

        // 5 then 5 bytes, as many as limit bytes 10: reused
        byte[] first = dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 5L);
        assertArrayEquals(first, dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 5L));

        // 1 more byte, past limit bytes 10: not reused
        assertFalse(java.util.Arrays.equals(first, dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 1L)));

        // one message as long as limit bytes 10: cached
        Cmm otherCmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .limitBytes(10)
            .create();
        byte[] whole = dataKey(otherCmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 10L);
        assertArrayEquals(whole, dataKey(otherCmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 0L));
    }

    @KeyringTest(name = "[caching-cmm] limit bytes defaults to 2^63 - 1 {0}")
    void limitBytesDefault(Mpl mpl) {
        //= spec/framework/caching-cmm.md#limit-bytes
        //= type=test
        //# If this parameter is not set, the caching CMM MUST set it to a value no more than 2^63-1.
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create();

        // 2^63 - 1 bytes: reused
        byte[] first = dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, Long.MAX_VALUE);
        assertArrayEquals(first, dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 0L));

        // 2^63 bytes: not reused
        assertFalse(java.util.Arrays.equals(first, dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 1L)));
    }

    // -----------------------------------------------------------------------
    // Decrypt Materials
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[caching-cmm] decryption materials come from the cache {0}")
    void decryptionMaterialsComeFromTheCache(Mpl mpl) {
        //= spec/framework/caching-cmm.md#decrypt-materials
        //= type=test
        //# If a cache entry is found, the caching CMM MUST return the decryption materials retrieved.
        //
        //= spec/framework/caching-cmm.md#decrypt-materials
        //= type=test
        //# If the [algorithm suite](algorithm-suites.md) requested does not contain an [Identity KDF](algorithm-suites.md#identity-kdf),
        //# the caching CMM MUST add the decryption materials obtained from the underlying CMM into the underlying CMC.
        //
        //= spec/framework/caching-cmm.md#decrypt-materials
        //= type=test
        //# If a cache entry is not found or the cache entry is expired, the caching CMM MUST attempt to obtain the decryption materials
        //# by making a call to the underlying CMM's [Decrypt Materials](cmm-interface.md#decrypt-materials).
        String cacheId = mpl.sharedCache(10);
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create();
        Cmm otherKeyCmm = mpl.cachingCmm()
            .keyring(otherKeyKeyring(mpl))
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create();
        GetEncryptionMaterialsOutput encrypted = mpl.defaultCmm().getEncryptionMaterials(
            ENCRYPTION_CONTEXT, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY);

        // cache entry not found, and the underlying CMM's keyring can't decrypt: fails
        otherKeyCmm.decryptMaterialsFailsWith(
            otherKeyCmm.decryptMaterialsRequest(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT),
            DATA_KEY_NOT_DECRYPTED_ERROR);

        // cache entry not found: succeeds
        cmm.decryptMaterials(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT);

        // cache entry found: succeeds
        assertArrayEquals(bytes(encrypted.getPlaintextDataKey()), bytes(otherKeyCmm
            .decryptMaterials(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .getPlaintextDataKey()));
    }

    @KeyringTest(name = "[caching-cmm] decryption with an Identity KDF suite bypasses the cache {0}")
    void identityKdfDecryptionBypassesTheCache(Mpl mpl) {
        //= spec/framework/caching-cmm.md#decrypt-materials
        //= type=test
        //# If the [algorithm suite](algorithm-suites.md) requested contains a [Identity KDF](algorithm-suites.md#identity-kdf),
        //# the caching CMM MUST obtain the decryption materials by making a call to the underlying CMM's [Decrypt Materials](cmm-interface.md#decrypt-materials) function.
        //
        //= spec/framework/caching-cmm.md#decrypt-materials
        //= type=test
        //# If the [algorithm suite](algorithm-suites.md) requested contains an Identity KDF,
        //# the caching CMM MUST NOT store the decryption materials in the underlying CMC.
        String cacheId = mpl.sharedCache(10);
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create();
        Cmm otherKeyCmm = mpl.cachingCmm()
            .keyring(otherKeyKeyring(mpl))
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create();
        GetEncryptionMaterialsOutput encrypted = mpl.defaultCmm().getEncryptionMaterials(
            ENCRYPTION_CONTEXT, ESDK_FORBID_ENCRYPT_ALLOW_DECRYPT, ALG_AES_256_GCM_IV12_TAG16_NO_KDF);

        // algorithm suite requested contains an Identity KDF: succeeds
        cmm.decryptMaterials(encrypted, ESDK_FORBID_ENCRYPT_ALLOW_DECRYPT);

        // The materials were not stored, so a keyring that can't decrypt fails.
        otherKeyCmm.decryptMaterialsFailsWith(
            otherKeyCmm.decryptMaterialsRequest(encrypted, ESDK_FORBID_ENCRYPT_ALLOW_DECRYPT),
            DATA_KEY_NOT_DECRYPTED_ERROR);
    }

    @KeyringTest(name = "[caching-cmm] cached decryption materials need a matching reproduced context {0}")
    void cachedDecryptionMaterialsNeedMatchingReproducedContext(Mpl mpl) {
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create();
        GetEncryptionMaterialsOutput encrypted = mpl.defaultCmm().getEncryptionMaterials(
            ENCRYPTION_CONTEXT, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY);
        cmm.decryptMaterials(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT);

        // matching reproduced encryption context: succeeds
        cmm.decryptMaterials(cmm.decryptMaterialsRequest(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .reproducedEncryptionContext(ENCRYPTION_CONTEXT));

        // conflicting reproduced encryption context: fails
        cmm.decryptMaterialsFailsWith(
            cmm.decryptMaterialsRequest(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .reproducedEncryptionContext(Map.of("a", "x")),
            ENCRYPTION_CONTEXT_MISMATCH_ERROR);
    }

    @KeyringTest(name = "[caching-cmm] cached decryption materials with required keys need them reproduced {0}")
    void cachedDecryptionMaterialsNeedRequiredKeysReproduced(Mpl mpl) {
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create();
        GetEncryptionMaterialsOutput encrypted = cmm.getEncryptionMaterials(
            cmm.getEncryptionMaterialsRequest(Map.of("tenant", "a"), ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .algorithmSuiteId(ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY)
                .requiredEncryptionContextKeys(List.of("tenant"))
                .maxPlaintextLength(1L));

        // The message stores no required pairs.
        // required pair reproduced: succeeds
        cmm.decryptMaterials(cmm.decryptMaterialsRequest(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .encryptionContext(Map.of())
            .reproducedEncryptionContext(Map.of("tenant", "a")));

        // required pair not reproduced: fails
        cmm.decryptMaterialsFailsWith(
            cmm.decryptMaterialsRequest(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .encryptionContext(Map.of()),
            DATA_KEY_NOT_DECRYPTED_ERROR);
    }

    @KeyringTest(name = "[caching-cmm] decrypt with an encrypted data key too long to serialize fails {0}")
    void encryptedDataKeyTooLongToSerializeFails(Mpl mpl) {
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(mpl.sharedCache(10))
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .create();
        EncryptedDataKey tooLong = Materials.withProviderInfo(edk(Cmm.NAMESPACE, Cmm.KEY_NAME, 1), new byte[65_536]);

        // provider info of 65,536 bytes: fails
        cmm.decryptMaterialsFailsWith(
            cmm.decryptMaterialsRequest()
                .algorithmSuiteId(ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY)
                .encryptedDataKeys(List.of(tooLong))
                .encryptionContext(Map.of())
                .commitmentPolicy(ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT),
            INVALID_CONFIGURATION_ERROR);
    }

    // -----------------------------------------------------------------------
    // Cache entry identifiers
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[caching-cmm] cache identifiers follow Appendix A {0}")
    void cacheIdentifiersFollowAppendixA(Mpl mpl) {
        //= spec/framework/caching-cmm.md#appendix-a-cache-entry-identifier-formulas
        //= type=test
        //# When accessing the underlying CMC,
        //# the caching CMM MUST use the formulas specified in this appendix
        //# in order to compute the [cache entry identifier](cryptographic-materials-cache.md#cache-identifier).
        //
        //= spec/framework/caching-cmm.md#get-encryption-materials
        //= type=test
        //# The caching CMM MUST use the formulas specified in [Appendix A](#appendix-a-cache-entry-identifier-formulas)
        //# in order to compute the [cache entry identifier](cryptographic-materials-cache.md#cache-identifier).
        //
        //= spec/framework/caching-cmm.md#decrypt-materials
        //= type=test
        //# The caching CMM MUST use the formulas specified in [Appendix A](#appendix-a-cache-entry-identifier-formulas)
        //# in order to compute the [cache entry identifier](cryptographic-materials-cache.md#cache-identifier).
        //
        //= spec/framework/caching-cmm.md#encryption-materials-without-algorithm-suite
        //= type=test
        //# If the Get Encryption Materials request does not specify an algorithm suite,
        //# then the cache entry identifier MUST be calculated
        //# as the SHA-384 hash of the concatenation of the following byte strings,
        //# in the order listed:
        //
        //= spec/framework/caching-cmm.md#encryption-materials-with-algorithm-suite
        //= type=test
        //# If the Get Encryption Materials request does specify an algorithm suite,
        //# then the cache entry identifier MUST be calculated
        //# as the SHA-384 hash of the concatenation of the following byte strings,
        //# in the order listed:
        //
        //= spec/framework/caching-cmm.md#decryption-materials
        //= type=test
        //# When the caching CMM receives a Decrypt Materials request,
        //# it MUST calculate the cache entry identifier as
        //# the SHA-384 hash of the concatenation of the following byte strings,
        //# in the order listed:
        String cacheId = mpl.sharedCache(10);
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create();
        byte[] encryptionContext = serializeEncryptionContext(ENCRYPTION_CONTEXT);

        // Get Encryption Materials request does not specify an algorithm suite: entry found
        cmm.getEncryptionMaterials(
            cmm.getEncryptionMaterialsRequest(ENCRYPTION_CONTEXT, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .maxPlaintextLength(1L));
        assertTrue(mpl.cacheHasEntry(cacheId, sha384(
            bytesOf(0x01, 0x00, 0x01, 0x00), utf8("partition"), bytesOf(0x00, 0x00, 0x00), encryptionContext)));

        // Get Encryption Materials request does specify an algorithm suite: entry found
        GetEncryptionMaterialsOutput encrypted = cmm.getEncryptionMaterials(
            cmm.getEncryptionMaterialsRequest(ENCRYPTION_CONTEXT, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
                .algorithmSuiteId(ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY)
                .maxPlaintextLength(1L));
        assertTrue(mpl.cacheHasEntry(cacheId, sha384(
            bytesOf(0x01, 0x00, 0x01, 0x00), utf8("partition"), bytesOf(0x00, 0x01, 0x00),
            SUITE_ID_BYTES, bytesOf(0x00), encryptionContext)));

        // Decrypt Materials request: entry found
        cmm.decryptMaterials(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT);
        assertTrue(mpl.cacheHasEntry(cacheId, sha384(
            bytesOf(0x01, 0x00, 0x02, 0x00), utf8("partition"), bytesOf(0x00), SUITE_ID_BYTES, bytesOf(0x00),
            sortedSerializedEdks(encrypted.getEncryptedDataKeys()), bytesOf(0x00), encryptionContext)));
    }

    @KeyringTest(name = "[caching-cmm] decryption materials are found in any encrypted data key order {0}")
    void decryptionFindsAnyEncryptedDataKeyOrder(Mpl mpl) {
        String cacheId = mpl.sharedCache(10);
        Cmm cmm = mpl.cachingCmm()
            .keyring(mpl.cmmKeyring())
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create();
        Cmm otherKeyCmm = mpl.cachingCmm()
            .keyring(otherKeyKeyring(mpl))
            .cacheId(cacheId)
            .cacheLimitTtlSeconds(TTL_SECONDS)
            .partitionId("partition")
            .create();
        GetEncryptionMaterialsOutput encrypted = mpl.defaultCmm().getEncryptionMaterials(
            ENCRYPTION_CONTEXT, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY);
        EncryptedDataKey ours = encrypted.getEncryptedDataKeys().get(0);
        EncryptedDataKey other = edk("other", "info", 1);
        cmm.decryptMaterials(cmm.decryptMaterialsRequest(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .encryptedDataKeys(List.of(ours, other)));

        // encrypted data keys in the other order: entry found
        otherKeyCmm.decryptMaterials(otherKeyCmm.decryptMaterialsRequest(encrypted, ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .encryptedDataKeys(List.of(other, ours)));
    }

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------

    /** A Raw AES keyring with {@link Cmm}'s namespace and key name but another wrapping key. */
    private static Keyring otherKeyKeyring(Mpl mpl) {
        byte[] otherWrappingKey = Cmm.WRAPPING_KEY.clone();
        otherWrappingKey[0] ^= 1;
        return mpl.rawAesKeyring()
            .keyNamespace(Cmm.NAMESPACE)
            .keyName(Cmm.KEY_NAME)
            .wrappingKey(otherWrappingKey)
            .wrappingAlg(AesWrappingAlg.ALG_AES256_GCM_IV12_TAG16)
            .create();
    }

    /** The plaintext data key of one encrypt of 1 byte with the committing suite. */
    private static byte[] dataKey(Cmm cmm) {
        return dataKey(cmm, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY, 1L);
    }

    /** The plaintext data key of one encrypt; a null {@code maxPlaintextLength} leaves the length unknown. */
    private static byte[] dataKey(Cmm cmm, aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId suite,
            Long maxPlaintextLength) {
        var request = cmm.getEncryptionMaterialsRequest(ENCRYPTION_CONTEXT,
                suite == ALG_AES_256_GCM_IV12_TAG16_NO_KDF
                    ? ESDK_FORBID_ENCRYPT_ALLOW_DECRYPT
                    : ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .algorithmSuiteId(suite);
        if (maxPlaintextLength != null) {
            request.maxPlaintextLength(maxPlaintextLength);
        }
        return bytes(cmm.getEncryptionMaterials(request).getPlaintextDataKey());
    }

    private static void sleepSeconds(int seconds) {
        try {
            Thread.sleep(seconds * 1000L);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError(e);
        }
    }

    /** The encryption context serialization in structures.md: pairs sorted by key, each length-prefixed. */
    private static byte[] serializeEncryptionContext(Map<String, String> encryptionContext) {
        if (encryptionContext.isEmpty()) {
            return new byte[0];
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        writeUint16(out, encryptionContext.size());
        // The test's keys are ASCII, so String order is UTF-8 byte order.
        for (Map.Entry<String, String> pair : new TreeMap<>(encryptionContext).entrySet()) {
            writeLengthPrefixed(out, utf8(pair.getKey()));
            writeLengthPrefixed(out, utf8(pair.getValue()));
        }
        return out.toByteArray();
    }

    /** Each encrypted data key in the message header's entry format, sorted, then concatenated. */
    private static byte[] sortedSerializedEdks(List<EncryptedDataKey> edks) {
        List<byte[]> serialized = new ArrayList<>();
        for (EncryptedDataKey edk : edks) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            writeLengthPrefixed(out, utf8(edk.getKeyProviderId()));
            writeLengthPrefixed(out, bytes(edk.getKeyProviderInfo()));
            writeLengthPrefixed(out, bytes(edk.getCiphertext()));
            serialized.add(out.toByteArray());
        }
        serialized.sort(java.util.Arrays::compareUnsigned);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        serialized.forEach(out::writeBytes);
        return out.toByteArray();
    }

    private static void writeUint16(ByteArrayOutputStream out, int value) {
        out.write(value >> 8);
        out.write(value);
    }

    private static void writeLengthPrefixed(ByteArrayOutputStream out, byte[] field) {
        writeUint16(out, field.length);
        out.writeBytes(field);
    }

    private static byte[] utf8(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] bytesOf(int... values) {
        byte[] out = new byte[values.length];
        for (int i = 0; i < values.length; i++) out[i] = (byte) values[i];
        return out;
    }

    private static byte[] sha384(byte[]... parts) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-384");
            for (byte[] part : parts) digest.update(part);
            return digest.digest();
        } catch (NoSuchAlgorithmException e) {
            throw new AssertionError(e);
        }
    }
}
