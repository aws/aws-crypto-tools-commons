package aws.cryptography.mpl.testserver.tests;

import static aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId.ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
import static aws.cryptography.mpl.testserver.tests.KeyringAssertions.assertThat;
import static aws.cryptography.mpl.testserver.tests.Materials.bytes;
import static aws.cryptography.mpl.testserver.tests.Materials.edk;
import static aws.cryptography.mpl.testserver.tests.Materials.materialsWithDataKey;
import static aws.cryptography.mpl.testserver.tests.MplErrors.INVALID_CONFIGURATION_ERROR;
import static aws.cryptography.mpl.testserver.tests.MplErrors.INVALID_MATERIALS_ERROR;
import static aws.cryptography.mpl.testserver.tests.MplErrors.NO_MATCHING_DATA_KEY_ERROR;
import static org.junit.jupiter.api.Assertions.assertEquals;

import aws.cryptography.mpl.testserver.client.model.AesWrappingAlg;
import aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId;
import aws.cryptography.mpl.testserver.client.model.EncryptedDataKey;
import aws.cryptography.mpl.testserver.client.model.EncryptionMaterials;
import aws.cryptography.mpl.testserver.client.model.MPLClientError;
import aws.cryptography.testserver.tests.ExpectedError;
import java.util.List;
import java.util.Map;

/**
 * Tests for the multi-keyring in multi-keyring.md.
 *
 * <p>Each test runs once for each language.
 * The test sends keyring calls, such as OnEncrypt, to that language's MPL.
 * Each language has a small server that receives the calls over HTTP and passes them to its MPL.
 *
 * <p>A multi-keyring holds a generator keyring and child keyrings that the same language's MPL created.
 * Most tests use Raw AES keyrings, each with its own key name and wrapping key,
 * so each encrypted data key (EDK) can be traced to the keyring that wrote it.
 * A static keyring stands in for a keyring that returns given materials, or none.
 */
@KeyringFeature({"multi", "raw-aes", "static-keyring"})
public class MultiKeyringTest implements KeyringTestDefaults, KeyringContract {

    private static final String NAMESPACE = "multi-keyring-test";

    /** An algorithm suite that does not sign, so a static keyring's materials need no signing key. */
    private static final AlgorithmSuiteId ALGORITHM_SUITE = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
    private static final int DATA_KEY_LENGTH = 32;

    private static final Map<String, String> ENCRYPTION_CONTEXT = Map.of("purpose", "multi-keyring-test");

    /** One value of 2^16 bytes, one more than the Raw AES keyring can serialize. */
    private static final Map<String, String> UNSERIALIZABLE_ENCRYPTION_CONTEXT = Map.of("keyA", "a".repeat(0x1_0000));

    /** The data key that the encryption materials already hold. */
    private static final byte[] EXISTING_DATA_KEY = bytes(DATA_KEY_LENGTH, 1);
    /** The data key that a static generator keyring returns. */
    private static final byte[] GENERATOR_DATA_KEY = bytes(DATA_KEY_LENGTH, 2);

    /** The error from a Raw AES keyring that cannot serialize the encryption context. */
    private static final ExpectedError UNSERIALIZABLE_ENCRYPTION_CONTEXT_ERROR = ExpectedError.builder()
        .kind("Validation")
        .build();

    @Override
    public AlgorithmSuiteId algorithmSuite() {
        return ALGORITHM_SUITE;
    }

    @Override
    public Map<String, String> encryptionContext() {
        return ENCRYPTION_CONTEXT;
    }

    // -----------------------------------------------------------------------
    // Initialization
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[multi] a generator keyring or a child keyring must be defined {0}")
    void generatorOrChildKeyringMustBeDefined(Mpl mpl) {
        //= spec/framework/multi-keyring.md#inputs
        //= type=test
        //# On keyring initialization, a keyring MUST define at least one of the following:
        //
        //= spec/framework/multi-keyring.md#generator-keyring
        //= type=test
        //# If the list of [child keyrings](#child-keyrings) is empty,
        //# a [generator keyring](#generator-keyring) MUST be defined for the keyring.
        //
        //= spec/framework/multi-keyring.md#child-keyrings
        //= type=test
        //# If this keyring does not have a [generator keyring](#generator-keyring), this list MUST NOT be empty.

        // generator keyring defined: succeeds
        mpl.multiKeyring()
            .generator(rawAesKeyring(mpl, "generator", 1))
            .create()
            .assertEncryptsAndDecrypts();

        // child keyrings not empty: succeeds
        Keyring childKeyringsOnly = mpl.multiKeyring()
            .childKeyring(rawAesKeyring(mpl, "child", 2))
            .create();
        EncryptionMaterials encrypted =
            childKeyringsOnly.onEncrypt(materialsWithDataKey(mpl.newEncryptionMaterials(), EXISTING_DATA_KEY));
        assertThat(encrypted).hasDataKey(EXISTING_DATA_KEY).hasEdkCount(1);

        // no generator keyring and child keyrings empty: fails
        mpl.multiKeyring()
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    // -----------------------------------------------------------------------
    // OnEncrypt
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[multi] OnEncrypt calls the generator keyring, then each child keyring {0}", pairs = true)
    void onEncryptCallsGeneratorThenEachChildKeyring(Mpl encryptingMpl, Mpl decryptingMpl) {
        Keyring multiKeyring = encryptingMpl.multiKeyring()
            .generator(rawAesKeyring(encryptingMpl, "generator", 1))
            .childKeyring(rawAesKeyring(encryptingMpl, "first-child", 2))
            .childKeyring(rawAesKeyring(encryptingMpl, "second-child", 3))
            .create();

        //= spec/framework/multi-keyring.md#onencrypt
        //= type=test
        //# If this keyring has a generator keyring,
        //# this keyring MUST first generate a plaintext data key using the generator keyring:
        //
        //= spec/framework/multi-keyring.md#onencrypt
        //= type=test
        //# - This keyring MUST first call the generator keyring's OnEncrypt
        //# using the input encryption materials as input.
        //
        //= spec/framework/multi-keyring.md#onencrypt
        //= type=test
        //# Next, for each [keyring](keyring-interface.md) in this keyring's list of [child keyrings](#child-keyrings),
        //# the keyring MUST call [OnEncrypt](keyring-interface.md#onencrypt).
        //
        //= spec/framework/multi-keyring.md#onencrypt
        //= type=test
        //# If all previous [OnEncrypt](keyring-interface.md#onencrypt) calls succeeded, this keyring MUST return
        //# the [encryption materials](structures.md#encryption-materials) returned by the last OnEncrypt call.

        // generator keyring, then each child keyring: succeeds
        EncryptionMaterials encrypted = multiKeyring.onEncrypt(encryptingMpl.newEncryptionMaterials());
        byte[] dataKey = bytes(encrypted.getPlaintextDataKey());
        assertThat(encrypted).hasEdkCount(3);
        List<EncryptedDataKey> edks = encrypted.getEncryptedDataKeys();
        assertThat(rawAesKeyring(decryptingMpl, "generator", 1)
            .onDecrypt(decryptingMpl.newDecryptionMaterials(), List.of(edks.get(0))))
            .hasDataKey(dataKey);
        assertThat(rawAesKeyring(decryptingMpl, "first-child", 2)
            .onDecrypt(decryptingMpl.newDecryptionMaterials(), List.of(edks.get(1))))
            .hasDataKey(dataKey);
        assertThat(rawAesKeyring(decryptingMpl, "second-child", 3)
            .onDecrypt(decryptingMpl.newDecryptionMaterials(), List.of(edks.get(2))))
            .hasDataKey(dataKey);
    }

    @KeyringTest(name = "[multi] OnEncrypt with a generator keyring fails on a plaintext data key {0}")
    void onEncryptWithGeneratorFailsOnExistingDataKey(Mpl mpl) {
        Keyring multiKeyring = mpl.multiKeyring()
            .generator(rawAesKeyring(mpl, "generator", 1))
            .create();

        //= spec/framework/multi-keyring.md#onencrypt
        //= type=test
        //# - If the input encryption materials already include a plaintext data key,
        //# OnEncrypt MUST fail.

        // input encryption materials do not include a plaintext data key: succeeds
        multiKeyring.onEncrypt(mpl.newEncryptionMaterials());

        // input encryption materials already include a plaintext data key: fails
        multiKeyring.onEncryptFailsWith(
            materialsWithDataKey(mpl.newEncryptionMaterials(), EXISTING_DATA_KEY), INVALID_MATERIALS_ERROR);
    }

    @KeyringTest(name = "[multi] OnEncrypt fails when the generator keyring fails {0}")
    void onEncryptFailsWhenGeneratorFails(Mpl mpl) {
        Keyring multiKeyring = mpl.multiKeyring()
            .generator(rawAesKeyring(mpl, "generator", 1))
            .create();

        //= spec/framework/multi-keyring.md#onencrypt
        //= type=test
        //# - If the generator keyring fails OnEncrypt,
        //# this OnEncrypt MUST also fail.

        // generator keyring OnEncrypt succeeds: succeeds
        multiKeyring.onEncrypt(mpl.newEncryptionMaterials());

        // generator keyring fails OnEncrypt: fails
        multiKeyring.onEncryptFailsWith(
            mpl.newEncryptionMaterials(UNSERIALIZABLE_ENCRYPTION_CONTEXT), UNSERIALIZABLE_ENCRYPTION_CONTEXT_ERROR);
    }

    @KeyringTest(name = "[multi] OnEncrypt fails when the generator keyring returns no plaintext data key {0}")
    void onEncryptFailsWhenGeneratorReturnsNoDataKey(Mpl mpl) {
        //= spec/framework/multi-keyring.md#onencrypt
        //= type=test
        //# - If the generator keyring returns encryption materials missing a plaintext data key,
        //# OnEncrypt MUST fail.
        //
        //= spec/framework/multi-keyring.md#generator-keyring
        //= type=test
        //# This keyring MUST implement the [Generate Data Key](keyring-interface.md#generate-data-key) behavior
        //# during [OnEncrypt](keyring-interface.md#onencrypt).
        //
        //= spec/framework/multi-keyring.md#generator-keyring
        //= type=test
        //# This means that this keyring MUST return [encryption materials](structures.md#encryption-materials) containing
        //# a plaintext data key on [OnEncrypt](keyring-interface.md#onencrypt).

        // generator keyring returns encryption materials containing a plaintext data key: succeeds
        Keyring generatorWithDataKey =
            mpl.staticKeyring(materialsWithDataKey(mpl.newEncryptionMaterials(), GENERATOR_DATA_KEY), null);
        EncryptionMaterials encrypted = mpl.multiKeyring()
            .generator(generatorWithDataKey)
            .create()
            .onEncrypt(mpl.newEncryptionMaterials());
        assertThat(encrypted).hasDataKey(GENERATOR_DATA_KEY);

        // generator keyring returns encryption materials missing a plaintext data key: fails
        Keyring generatorWithoutDataKey = mpl.staticKeyring(null, null);
        mpl.multiKeyring()
            .generator(generatorWithoutDataKey)
            .create()
            .onEncryptFailsWith(mpl.newEncryptionMaterials(), INVALID_MATERIALS_ERROR);
    }

    @KeyringTest(name = "[multi] OnEncrypt without a generator keyring needs a plaintext data key {0}")
    void onEncryptWithoutGeneratorNeedsDataKey(Mpl mpl) {
        Keyring multiKeyring = mpl.multiKeyring()
            .childKeyring(rawAesKeyring(mpl, "child", 2))
            .create();

        //= spec/framework/multi-keyring.md#onencrypt
        //= type=test
        //# If this keyring does not have a [generator keyring](#generator-keyring),
        //# and the input [encryption materials](structures.md#encryption-materials)
        //# does not include a plaintext data key, OnEncrypt MUST fail.

        // no generator keyring, input encryption materials include a plaintext data key: succeeds
        EncryptionMaterials encrypted =
            multiKeyring.onEncrypt(materialsWithDataKey(mpl.newEncryptionMaterials(), EXISTING_DATA_KEY));
        assertThat(encrypted).hasDataKey(EXISTING_DATA_KEY).hasEdkCount(1);

        // no generator keyring, input encryption materials do not include a plaintext data key: fails
        multiKeyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), INVALID_MATERIALS_ERROR);
    }

    @KeyringTest(name = "[multi] OnEncrypt fails when a child keyring fails {0}")
    void onEncryptFailsWhenChildKeyringFails(Mpl mpl) {
        //= spec/framework/multi-keyring.md#onencrypt
        //= type=test
        //# If the child keyring's [OnEncrypt](keyring-interface.md#onencrypt) fails, this OnEncrypt MUST also fail.

        // child keyring's OnEncrypt succeeds: succeeds
        mpl.multiKeyring()
            .generator(rawAesKeyring(mpl, "generator", 1))
            .childKeyring(rawAesKeyring(mpl, "child", 2))
            .create()
            .onEncrypt(mpl.newEncryptionMaterials());

        // child keyring's OnEncrypt fails: fails
        Keyring childWithoutDataKey = mpl.staticKeyring(mpl.newEncryptionMaterials(), null);
        mpl.multiKeyring()
            .generator(rawAesKeyring(mpl, "generator", 1))
            .childKeyring(childWithoutDataKey)
            .create()
            .onEncryptFailsWith(mpl.newEncryptionMaterials(), INVALID_MATERIALS_ERROR);
    }

    // -----------------------------------------------------------------------
    // OnDecrypt
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[multi] OnDecrypt tries the generator keyring first {0}")
    void onDecryptTriesGeneratorFirst(Mpl mpl) {
        Keyring child = rawAesKeyring(mpl, "child", 2);
        List<EncryptedDataKey> childEdks = child.onEncrypt(mpl.newEncryptionMaterials()).getEncryptedDataKeys();
        Keyring generatorWithDataKey =
            mpl.staticKeyring(null, materialsWithDataKey(mpl.newDecryptionMaterials(), GENERATOR_DATA_KEY));
        Keyring multiKeyring = mpl.multiKeyring()
            .generator(generatorWithDataKey)
            .childKeyring(child)
            .create();

        //= spec/framework/multi-keyring.md#ondecrypt
        //= type=test
        //# Otherwise, OnDecrypt MUST first attempt to decrypt the [encrypted data keys](structures.md#encrypted-data-keys-1)
        //# in the input [decryption materials](structures.md#decryption-materials) using its
        //# [generator keyring](#generator-keyring).
        //
        //= spec/framework/multi-keyring.md#ondecrypt
        //= type=test
        //# If [OnDecrypt](keyring-interface.md#ondecrypt) returns [decryption materials](structures.md#decryption-materials)
        //# containing a plaintext data key, the multi-keyring MUST immediately return the modified decryption materials.

        // generator keyring returns decryption materials containing a plaintext data key: succeeds
        assertThat(multiKeyring.onDecrypt(mpl.newDecryptionMaterials(), childEdks))
            .hasDataKey(GENERATOR_DATA_KEY);
    }

    @KeyringTest(name = "[multi] OnDecrypt tries each child keyring until one decrypts {0}", pairs = true)
    void onDecryptTriesChildKeyringsUntilOneDecrypts(Mpl encryptingMpl, Mpl decryptingMpl) {
        EncryptionMaterials firstChildEncrypted =
            rawAesKeyring(encryptingMpl, "first-child", 2).onEncrypt(encryptingMpl.newEncryptionMaterials());
        EncryptionMaterials secondChildEncrypted =
            rawAesKeyring(encryptingMpl, "second-child", 3).onEncrypt(encryptingMpl.newEncryptionMaterials());
        Keyring multiKeyring = decryptingMpl.multiKeyring()
            .generator(rawAesKeyring(decryptingMpl, "generator", 1))
            .childKeyring(rawAesKeyring(decryptingMpl, "first-child", 2))
            .childKeyring(rawAesKeyring(decryptingMpl, "second-child", 3))
            .create();

        //= spec/framework/multi-keyring.md#ondecrypt
        //= type=test
        //# If the generator keyring is unable to decrypt
        //# the materials, the multi-keyring MUST attempt to decrypt using its child keyrings,
        //# until one either succeeds in decryption or all have failed.
        //
        //= spec/framework/multi-keyring.md#ondecrypt
        //= type=test
        //# For each [keyring](keyring-interface.md) to be used for decryption,
        //# the multi-keyring MUST call that keyring's [OnDecrypt](keyring-interface.md#ondecrypt) using
        //# the unmodified [decryption materials](structures.md#decryption-materials) and the input
        //# [encrypted data key](structures.md#encrypted-data-key) list.
        //
        //= spec/framework/multi-keyring.md#ondecrypt
        //= type=test
        //# If the child keyring's OnDecrypt call fails, the multi-keyring MUST collect the error and continue
        //# to the next keyring, if any.

        // generator keyring is unable to decrypt, first child keyring succeeds: succeeds
        assertThat(multiKeyring.onDecrypt(
            decryptingMpl.newDecryptionMaterials(), firstChildEncrypted.getEncryptedDataKeys()))
            .hasDataKey(bytes(firstChildEncrypted.getPlaintextDataKey()));

        // generator keyring and first child keyring are unable to decrypt, second child keyring succeeds: succeeds
        assertThat(multiKeyring.onDecrypt(
            decryptingMpl.newDecryptionMaterials(), secondChildEncrypted.getEncryptedDataKeys()))
            .hasDataKey(bytes(secondChildEncrypted.getPlaintextDataKey()));
    }

    @KeyringTest(name = "[multi] OnDecrypt fails when every keyring fails {0}")
    void onDecryptFailsWhenEveryKeyringFails(Mpl mpl) {
        Keyring child = rawAesKeyring(mpl, "child", 2);
        List<EncryptedDataKey> childEdks = child.onEncrypt(mpl.newEncryptionMaterials()).getEncryptedDataKeys();
        Keyring multiKeyring = mpl.multiKeyring()
            .generator(rawAesKeyring(mpl, "generator", 1))
            .childKeyring(child)
            .create();

        //= spec/framework/multi-keyring.md#ondecrypt
        //= type=test
        //# If, after calling [OnDecrypt](keyring-interface.md#ondecrypt) on every [child keyring](#child-keyrings)
        //# (and possibly the [generator keyring](#generator-keyring)), the [decryption materials](structures.md#decryption-materials)
        //# still do not contain a plaintext data key, OnDecrypt MUST return a failure message containing the
        //# collected failure messages from the child keyrings.

        // child keyring decrypts: succeeds
        multiKeyring.onDecrypt(mpl.newDecryptionMaterials(), childEdks);

        // generator keyring and every child keyring are unable to decrypt: fails
        List<EncryptedDataKey> oneEdkThatDoesntMatch = List.of(edk("other-namespace", "generator", 1));
        MPLClientError error = multiKeyring
            .onDecryptFailsWith(mpl.newDecryptionMaterials(), oneEdkThatDoesntMatch, NO_MATCHING_DATA_KEY_ERROR)
            .error();
        assertEquals(2, error.getCollectedErrors().size(), "one collected error per keyring tried");
    }

    // -----------------------------------------------------------------------
    // Checks every keyring must pass
    // -----------------------------------------------------------------------

    @Override
    public Keyring workingKeyring(Mpl mpl) {
        return mpl.multiKeyring()
            .generator(rawAesKeyring(mpl, "generator", 1))
            .childKeyring(rawAesKeyring(mpl, "child", 2))
            .create();
    }

    /** One EDK for another key namespace and one for another key name. */
    @Override
    public List<EncryptedDataKey> edksThatDontMatch() {
        return List.of(
            edk("other-namespace", "generator", 1),
            edk(NAMESPACE, "other-key-name", 2));
    }

    @Override
    @KeyringTest
    @ContractException(reason = "multi-keyring.md#onencrypt: with a generator keyring, "
        + "OnEncrypt MUST fail if the input encryption materials already include a plaintext data key")
    public void keepsAnExistingDataKeyOnEncrypt(Mpl mpl) {
    }

    @Override
    @KeyringTest
    public void rejectsDecryptionMaterialsThatHaveADataKey(Mpl mpl) {
        //= spec/framework/multi-keyring.md#ondecrypt
        //= type=test
        //# If the decryption materials already contain a plaintext data key,
        //# the keyring MUST fail
        //# and MUST NOT modify the [decryption materials](structures.md#decryption-materials).
        KeyringContract.super.rejectsDecryptionMaterialsThatHaveADataKey(mpl);
    }

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------

    /** A Raw AES keyring with {@code keyName}. Each {@code seed} gives a different wrapping key. */
    private static Keyring rawAesKeyring(Mpl mpl, String keyName, int seed) {
        return mpl.rawAesKeyring()
            .keyNamespace(NAMESPACE)
            .keyName(keyName)
            .wrappingKey(bytes(32, seed))
            .wrappingAlg(AesWrappingAlg.ALG_AES256_GCM_IV12_TAG16)
            .create();
    }
}
