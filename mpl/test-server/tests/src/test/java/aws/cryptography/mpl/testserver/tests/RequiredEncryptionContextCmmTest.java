package aws.cryptography.mpl.testserver.tests;

import static aws.cryptography.mpl.testserver.tests.Materials.bytes;
import static aws.cryptography.mpl.testserver.tests.Materials.edk;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.mpl.testserver.client.model.AesWrappingAlg;
import aws.cryptography.mpl.testserver.client.model.DecryptMaterialsInput;
import aws.cryptography.mpl.testserver.client.model.EncryptedDataKey;
import aws.cryptography.mpl.testserver.client.model.GetEncryptionMaterialsOutput;
import aws.cryptography.testserver.tests.EncryptionContextInputs;
import aws.cryptography.testserver.tests.Example;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The Required Encryption Context CMM, from required-encryption-context-cmm.md.
 *
 * <p>Unless a test says otherwise, the CMM requires {@link #REQUIRED_KEY} and gets its materials from
 * {@link Mpl#defaultCmm()}, a Default CMM over a Raw AES keyring with one fixed wrapping key.
 * So the CMMs that two languages build decrypt each other's encrypted data keys.
 */
@KeyringFeature({"raw-aes", "default-cmm", "required-encryption-context-cmm"})
public class RequiredEncryptionContextCmmTest implements CmmContract {

    private static final String REQUIRED_KEY = "purpose";
    private static final String REQUIRED_VALUE = "test";
    private static final String OTHER_KEY = "tenant";
    private static final Map<String, String> CONTEXT = pairs(REQUIRED_KEY, REQUIRED_VALUE, OTHER_KEY, "acme");

    @Override
    public Cmm workingCmm(Mpl mpl) {
        return mpl.requiredEncryptionContextCmm()
            .underlyingCmm(mpl.defaultCmm())
            .requiredEncryptionContextKeys(List.of(REQUIRED_KEY))
            .create();
    }

    @Override
    public Map<String, String> encryptionContext() {
        return CONTEXT;
    }

    @Override
    public List<EncryptedDataKey> edksThatDontMatch() {
        return List.of(
            edk("other-namespace", Cmm.KEY_NAME, 1),
            edk(Cmm.NAMESPACE, "other-key-name", 2));
    }

    // -----------------------------------------------------------------------
    // Overview
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[required-encryption-context-cmm] the set of keys must exist in every request and in the materials {0}")
    void setOfKeysMustExistInRequestsAndMaterials(Mpl mpl) {
        Cmm cmm = workingCmm(mpl);

        //= spec/framework/required-encryption-context-cmm.md#overview
        //= type=test
        //# This set of keys MUST
        // set of keys exist in the encryption context of the Encryption Materials Request: succeeds
        GetEncryptionMaterialsOutput encrypted =
            cmm.getEncryptionMaterials(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);
        // set of keys do not exist in the encryption context of the Encryption Materials Request: fails
        cmm.getEncryptionMaterialsFails(pairs(OTHER_KEY, CONTEXT.get(OTHER_KEY)), CONTRACT_POLICY, CONTRACT_SUITE);
        // set of keys exist in the required encryption context keys for returned encryption materials
        assertTrue(requiredKeys(encrypted).contains(REQUIRED_KEY),
            "the materials must require " + REQUIRED_KEY + ", but require " + requiredKeys(encrypted));
        // set of keys exist in the reproduced encryption context of the Decrypt Materials Request: succeeds
        cmm.decryptMaterials(cmm.decryptMaterialsRequest(encrypted, CONTRACT_POLICY)
            .reproducedEncryptionContext(Map.of(REQUIRED_KEY, REQUIRED_VALUE)));
        // set of keys do not exist in the reproduced encryption context of the Decrypt Materials Request: fails
        cmm.decryptMaterialsFails(cmm.decryptMaterialsRequest(encrypted, CONTRACT_POLICY)
            .reproducedEncryptionContext(Map.of(OTHER_KEY, CONTEXT.get(OTHER_KEY))));
    }

    // -----------------------------------------------------------------------
    // Initialization
    // -----------------------------------------------------------------------

    @KeyringTest(name = "[required-encryption-context-cmm] needs required encryption context keys {0}")
    void createNeedsRequiredEncryptionContextKeys(Mpl mpl) {
        //= spec/framework/required-encryption-context-cmm.md#initialization
        //= type=test
        //# On Required Encryption Context CMM initialization,
        //# the caller MUST provide the following values:
        // Required Encryption Context Keys: succeeds
        mpl.requiredEncryptionContextCmm()
            .underlyingCmm(mpl.defaultCmm())
            .requiredEncryptionContextKeys(List.of(REQUIRED_KEY))
            .create();
        // no Required Encryption Context Keys: fails
        mpl.requiredEncryptionContextCmm()
            .underlyingCmm(mpl.defaultCmm())
            .createFails();
    }

    @KeyringTest(name = "[required-encryption-context-cmm] needs an underlying CMM or a keyring {0}")
    void createNeedsUnderlyingCmmOrKeyring(Mpl mpl) {
        //= spec/framework/required-encryption-context-cmm.md#initialization
        //= type=test
        //# Additionally, the caller MUST provide one of the following values:
        // Underlying Cryptographic Materials Manager (CMM): succeeds
        mpl.requiredEncryptionContextCmm()
            .underlyingCmm(mpl.defaultCmm())
            .requiredEncryptionContextKeys(List.of(REQUIRED_KEY))
            .create();
        // neither Underlying Cryptographic Materials Manager (CMM) nor Keyring: fails
        mpl.requiredEncryptionContextCmm()
            .requiredEncryptionContextKeys(List.of(REQUIRED_KEY))
            .createFails();
        // both Underlying Cryptographic Materials Manager (CMM) and Keyring: fails
        mpl.requiredEncryptionContextCmm()
            .underlyingCmm(mpl.defaultCmm())
            .keyring(rawAesKeyring(mpl, Cmm.KEY_NAME))
            .requiredEncryptionContextKeys(List.of(REQUIRED_KEY))
            .createFails();
    }

    /**
     * A CMM built from a keyring makes encrypted data keys that a Default CMM over the same keyring decrypts,
     * and that a Default CMM over a keyring with another key name does not.
     */
    @KeyringTest(name = "[required-encryption-context-cmm] a keyring gets a Default CMM {0} {1}", pairs = true)
    void keyringMustGetADefaultCmm(Mpl encryptingMpl, Mpl decryptingMpl) {
        Cmm cmm = encryptingMpl.requiredEncryptionContextCmm()
            .keyring(rawAesKeyring(encryptingMpl, Cmm.KEY_NAME))
            .requiredEncryptionContextKeys(List.of(REQUIRED_KEY))
            .createUnlessKnownBug("required-encryption-context-cmm-rejects-keyring");
        GetEncryptionMaterialsOutput encrypted =
            cmm.getEncryptionMaterials(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);

        //= spec/framework/required-encryption-context-cmm.md#initialization
        //= type=test
        //# If the caller provides a keyring,
        //# then the Required Encryption Context CMM MUST set its underlying CMM
        //# to a [default CMM](default-cmm.md) initialized with the keyring.
        // default CMM initialized with the keyring: succeeds
        assertArrayEquals(bytes(encrypted.getPlaintextDataKey()), bytes(decryptingMpl.defaultCmm()
            .decryptMaterials(encrypted, CONTRACT_POLICY).getPlaintextDataKey()));
        // default CMM initialized with another keyring: fails
        Cmm otherDefaultCmm = decryptingMpl.defaultCmm(rawAesKeyring(decryptingMpl, "other-key-name"));
        otherDefaultCmm.decryptMaterialsFails(otherDefaultCmm.decryptMaterialsRequest(encrypted, CONTRACT_POLICY));
    }

    /** No spec rule says so: the main reference rejects an empty list of required encryption context keys. */
    @KeyringTest(name = "[required-encryption-context-cmm] rejects no required encryption context keys {0}")
    void createRejectsEmptyRequiredEncryptionContextKeys(Mpl mpl) {
        // one required encryption context key: succeeds
        mpl.requiredEncryptionContextCmm()
            .underlyingCmm(mpl.defaultCmm())
            .requiredEncryptionContextKeys(List.of(REQUIRED_KEY))
            .create();
        // no required encryption context keys: fails
        mpl.requiredEncryptionContextCmm()
            .underlyingCmm(mpl.defaultCmm())
            .requiredEncryptionContextKeys(List.of())
            .createFails();
    }

    // -----------------------------------------------------------------------
    // Get Encryption Materials
    // -----------------------------------------------------------------------

    /** Encryption contexts with at least one pair. */
    static List<Example<Map<String, String>>> nonEmptyEncryptionContexts() {
        return EncryptionContextInputs.validEncryptionContexts().stream()
            .filter(example -> !example.value().isEmpty())
            .toList();
    }

    /** The CMM requires every key of the encryption context, then the context loses its last key. */
    @KeyringTest(
        name = "[required-encryption-context-cmm] encryption context must hold every required key, {0} {1}",
        inputs = "nonEmptyEncryptionContexts")
    void encryptionContextMustHaveRequiredKeys(Example<Map<String, String>> context, Mpl mpl) {
        List<String> keys = List.copyOf(context.value().keySet());
        Cmm cmm = mpl.requiredEncryptionContextCmm()
            .underlyingCmm(mpl.defaultCmm())
            .requiredEncryptionContextKeys(keys)
            .create();
        Map<String, String> withoutLastKey = new LinkedHashMap<>(context.value());
        withoutLastKey.remove(keys.get(keys.size() - 1));

        //= spec/framework/required-encryption-context-cmm.md#get-encryption-materials
        //= type=test
        //# The encryption context on the [encryption materials request](./cmm-interface.md#encryption-materials-request)
        //# MUST contain a value for every key in the configured [required encryption context keys](#required-encryption-context-keys)
        //# or this request MUST fail.
        // encryption context contains a value for every key in the configured required encryption context keys: succeeds
        cmm.getEncryptionMaterials(context.value(), CONTRACT_POLICY, CONTRACT_SUITE);
        // encryption context does not contain a value for a key in the configured required encryption context keys: fails
        cmm.getEncryptionMaterialsFails(withoutLastKey, CONTRACT_POLICY, CONTRACT_SUITE);
    }

    /**
     * The failing underlying CMM is a Default CMM over a static keyring with no encryption materials,
     * so its OnEncrypt fails.
     */
    @KeyringTest(
        feature = {"raw-aes", "default-cmm", "static-keyring", "required-encryption-context-cmm"},
        name = "[required-encryption-context-cmm] calls the underlying Get Encryption Materials {0}")
    void getEncryptionMaterialsMustCallUnderlyingCmm(Mpl mpl) {
        Cmm underlyingCmm = mpl.defaultCmm();
        Cmm cmm = requiredEncryptionContextCmm(mpl, underlyingCmm, List.of(REQUIRED_KEY));
        Cmm failingUnderlyingCmm = mpl.defaultCmm(mpl.staticKeyring(null, null));
        Cmm cmmOverFailingCmm = requiredEncryptionContextCmm(mpl, failingUnderlyingCmm, List.of(REQUIRED_KEY));

        //= spec/framework/required-encryption-context-cmm.md#get-encryption-materials
        //= type=test
        //# The Required Encryption Context CMM MUST attempt to obtain [encryption materials](./structures.md#encryption-materials)
        //# by making a call to the [underlying CMM's](#underlying-cryptographic-materials-manager)
        //# [Get Encryption Materials](cmm-interface.md#get-encryption-materials).
        // underlying CMM's Get Encryption Materials succeeds: succeeds
        GetEncryptionMaterialsOutput encrypted =
            cmm.getEncryptionMaterials(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);
        assertArrayEquals(bytes(encrypted.getPlaintextDataKey()), bytes(underlyingCmm
            .decryptMaterials(encrypted, CONTRACT_POLICY).getPlaintextDataKey()));
        // underlying CMM's Get Encryption Materials fails: fails
        cmmOverFailingCmm.getEncryptionMaterialsFails(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);
    }

    /**
     * The outer CMM requires {@link #REQUIRED_KEY} and its underlying CMM, another Required Encryption Context CMM,
     * requires {@link #OTHER_KEY}.
     * The Default CMM under both puts the keys of its request into the materials.
     * So the materials hold {@link #REQUIRED_KEY} only when the outer CMM put it in the request to the inner one.
     */
    @KeyringTest(name = "[required-encryption-context-cmm] required keys go in the underlying request {0}")
    void requiredKeysMustBeInUnderlyingRequest(Mpl mpl) {
        Cmm innerCmm = requiredEncryptionContextCmm(mpl, mpl.defaultCmm(), List.of(OTHER_KEY));
        Cmm outerCmm = requiredEncryptionContextCmm(mpl, innerCmm, List.of(REQUIRED_KEY));

        GetEncryptionMaterialsOutput encrypted =
            outerCmm.getEncryptionMaterials(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);

        //= spec/framework/required-encryption-context-cmm.md#get-encryption-materials
        //= type=test
        //# All configured [required encryption context keys](#required-encryption-context-keys)
        //# MUST exist in the required encryption context keys
        //# of the [encryption materials request](./cmm-interface.md#encryption-materials-request)
        //# to the [underlying CMM's](#underlying-cryptographic-materials-manager).
        assertTrue(requiredKeys(encrypted).containsAll(List.of(REQUIRED_KEY, OTHER_KEY)),
            "the materials must require the keys of both CMMs, but require " + requiredKeys(encrypted));
    }

    @KeyringTest(name = "[required-encryption-context-cmm] encryption materials require the configured keys {0}")
    void encryptionMaterialsMustHaveRequiredKeys(Mpl mpl) {
        List<String> keys = List.of(REQUIRED_KEY, OTHER_KEY);
        Cmm cmm = requiredEncryptionContextCmm(mpl, mpl.defaultCmm(), keys);

        GetEncryptionMaterialsOutput encrypted = cmm.getEncryptionMaterials(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);

        //= spec/framework/required-encryption-context-cmm.md#get-encryption-materials
        //= type=test
        //# The obtained [encryption materials](./structures.md#encryption-materials) MUST
        //# have all configured [required encryption context keys](#required-encryption-context-keys)
        //# in it's [required encryption context keys](./structures.md#required-encryption-context-keys).
        assertTrue(requiredKeys(encrypted).containsAll(keys),
            "the materials must require " + keys + ", but require " + requiredKeys(encrypted));
    }

    // -----------------------------------------------------------------------
    // Decrypt Materials
    // -----------------------------------------------------------------------

    @KeyringTest(
        name = "[required-encryption-context-cmm] reproduced encryption context must hold every required key {0} {1}",
        pairs = true)
    void reproducedEncryptionContextMustHaveRequiredKeys(Mpl encryptingMpl, Mpl decryptingMpl) {
        GetEncryptionMaterialsOutput encrypted =
            workingCmm(encryptingMpl).getEncryptionMaterials(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);
        Cmm cmm = workingCmm(decryptingMpl);

        //= spec/framework/required-encryption-context-cmm.md#decrypt-materials
        //= type=test
        //# The reproduced encryption context on the [decrypt materials request](./cmm-interface.md#decrypt-materials-request)
        //# MUST contain a value for every key in the configured [required encryption context keys](#required-encryption-context-keys)
        //# or this request MUST fail.
        // reproduced encryption context contains a value for every key in the configured required encryption context keys: succeeds
        cmm.decryptMaterials(cmm.decryptMaterialsRequest(encrypted, CONTRACT_POLICY)
            .reproducedEncryptionContext(Map.of(REQUIRED_KEY, REQUIRED_VALUE)));
        // reproduced encryption context does not contain a value for a key in the configured required encryption context keys: fails
        cmm.decryptMaterialsFails(cmm.decryptMaterialsRequest(encrypted, CONTRACT_POLICY)
            .reproducedEncryptionContext(Map.of(OTHER_KEY, CONTEXT.get(OTHER_KEY))));
        // no reproduced encryption context: fails
        cmm.decryptMaterialsFails(cmm.decryptMaterialsRequest(encrypted, CONTRACT_POLICY));
    }

    /**
     * The request leaves {@link #REQUIRED_KEY} out of the encryption context and has it only in the
     * reproduced encryption context, as a message header leaves it out.
     * The Default CMM under this CMM adds it back, and the keyring needs it to decrypt.
     * So the data key comes back only when this CMM passed the reproduced encryption context on unchanged.
     */
    @KeyringTest(
        name = "[required-encryption-context-cmm] calls the underlying decrypt materials with the unchanged request {0} {1}",
        pairs = true)
    void decryptMaterialsMustCallUnderlyingCmmWithUnchangedRequest(Mpl encryptingMpl, Mpl decryptingMpl) {
        GetEncryptionMaterialsOutput encrypted =
            workingCmm(encryptingMpl).getEncryptionMaterials(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);
        Cmm cmm = workingCmm(decryptingMpl);

        //= spec/framework/required-encryption-context-cmm.md#decrypt-materials
        //= type=test
        //# The Required Encryption Context
        //# CMM MUST attempt to obtain [decryption materials](./structures.md#decryption-materials)
        //# by making a call to the [underlying CMM's](#underlying-cryptographic-materials-manager)
        //# [decrypt materials](cmm-interface.md#decrypt-materials) interface
        //# with the unchanged [decrypt materials request](./cmm-interface.md#decrypt-materials-request).
        // underlying CMM's decrypt materials succeeds: succeeds
        assertArrayEquals(bytes(encrypted.getPlaintextDataKey()),
            bytes(cmm.decryptMaterials(requestWithoutRequiredKey(cmm, encrypted)).getPlaintextDataKey()));
        // underlying CMM's decrypt materials fails: fails
        cmm.decryptMaterialsFails(requestWithoutRequiredKey(cmm, encrypted).encryptedDataKeys(edksThatDontMatch()));
    }

    /** The request leaves {@link #REQUIRED_KEY} out of the encryption context, as a message header does. */
    @KeyringTest(
        name = "[required-encryption-context-cmm] decryption materials hold the configured keys {0} {1}",
        pairs = true)
    void decryptionMaterialsMustHaveRequiredKeys(Mpl encryptingMpl, Mpl decryptingMpl) {
        GetEncryptionMaterialsOutput encrypted =
            workingCmm(encryptingMpl).getEncryptionMaterials(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);
        Cmm cmm = workingCmm(decryptingMpl);

        Map<String, String> decryptedContext =
            cmm.decryptMaterials(requestWithoutRequiredKey(cmm, encrypted)).getEncryptionContext();

        //= spec/framework/required-encryption-context-cmm.md#decrypt-materials
        //= type=test
        //# The obtained [decryption materials](./structures.md#decryption-materials) MUST
        //# have all configured [required encryption context keys](#required-encryption-context-keys)
        //# in it's [encryption context](./structures.md#encryption-context-2).
        assertNotNull(decryptedContext, "the decryption materials must have an encryption context");
        assertEquals(REQUIRED_VALUE, decryptedContext.get(REQUIRED_KEY),
            "the decryption materials encryption context must hold " + REQUIRED_KEY);
    }

    /**
     * The outer CMM requires {@link #REQUIRED_KEY} and its underlying CMM, another Required Encryption Context CMM,
     * requires {@link #OTHER_KEY}.
     * The request leaves both keys out of the encryption context and has them only in the reproduced encryption context.
     */
    @KeyringTest(
        name = "[required-encryption-context-cmm] decryption materials from an underlying Required Encryption Context CMM hold the configured keys {0}")
    void decryptionMaterialsFromRequiredEncryptionContextCmmMustHaveRequiredKeys(Mpl mpl) {
        Cmm innerCmm = requiredEncryptionContextCmm(mpl, mpl.defaultCmm(), List.of(OTHER_KEY));
        Cmm outerCmm = requiredEncryptionContextCmm(mpl, innerCmm, List.of(REQUIRED_KEY));
        GetEncryptionMaterialsOutput encrypted =
            outerCmm.getEncryptionMaterials(CONTEXT, CONTRACT_POLICY, CONTRACT_SUITE);
        Map<String, String> headerContext = new LinkedHashMap<>(encrypted.getEncryptionContext());
        headerContext.keySet().removeAll(CONTEXT.keySet());

        Map<String, String> decryptedContext = outerCmm.decryptMaterials(outerCmm
                .decryptMaterialsRequest(encrypted, CONTRACT_POLICY)
                .encryptionContext(headerContext)
                .reproducedEncryptionContext(CONTEXT))
            .getEncryptionContext();

        //= spec/framework/required-encryption-context-cmm.md#decrypt-materials
        //= type=test
        //# The obtained [decryption materials](./structures.md#decryption-materials) MUST
        //# have all configured [required encryption context keys](#required-encryption-context-keys)
        //# in it's [encryption context](./structures.md#encryption-context-2).
        assertNotNull(decryptedContext, "the decryption materials must have an encryption context");
        assertEquals(REQUIRED_VALUE, decryptedContext.get(REQUIRED_KEY),
            "the decryption materials encryption context must hold " + REQUIRED_KEY);
    }

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------

    private static Cmm requiredEncryptionContextCmm(Mpl mpl, Cmm underlyingCmm, List<String> keys) {
        return mpl.requiredEncryptionContextCmm()
            .underlyingCmm(underlyingCmm)
            .requiredEncryptionContextKeys(keys)
            .create();
    }

    /** A Raw AES keyring with {@link Cmm}'s namespace and wrapping key. */
    private static Keyring rawAesKeyring(Mpl mpl, String keyName) {
        return mpl.rawAesKeyring()
            .keyNamespace(Cmm.NAMESPACE)
            .keyName(keyName)
            .wrappingKey(Cmm.WRAPPING_KEY)
            .wrappingAlg(AesWrappingAlg.ALG_AES256_GCM_IV12_TAG16)
            .create();
    }

    /** A DecryptMaterials request with {@link #REQUIRED_KEY} only in the reproduced encryption context. */
    private static DecryptMaterialsInput.Builder requestWithoutRequiredKey(Cmm cmm,
            GetEncryptionMaterialsOutput encrypted) {
        Map<String, String> headerContext = new LinkedHashMap<>(encrypted.getEncryptionContext());
        headerContext.remove(REQUIRED_KEY);
        return cmm.decryptMaterialsRequest(encrypted, CONTRACT_POLICY)
            .encryptionContext(headerContext)
            .reproducedEncryptionContext(Map.of(REQUIRED_KEY, REQUIRED_VALUE));
    }

    /** The required encryption context keys of {@code encrypted}. A server that sends none gives an empty list. */
    private static List<String> requiredKeys(GetEncryptionMaterialsOutput encrypted) {
        List<String> keys = encrypted.getRequiredEncryptionContextKeys();
        return keys == null ? List.of() : keys;
    }

    /** A map of the given keys and values, in that order. */
    private static Map<String, String> pairs(String... keysAndValues) {
        Map<String, String> map = new LinkedHashMap<>();
        for (int i = 0; i < keysAndValues.length; i += 2) {
            map.put(keysAndValues[i], keysAndValues[i + 1]);
        }
        return Collections.unmodifiableMap(map);
    }
}
