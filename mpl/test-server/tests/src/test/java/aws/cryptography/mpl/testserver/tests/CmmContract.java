package aws.cryptography.mpl.testserver.tests;

import static aws.cryptography.mpl.testserver.tests.Materials.bytes;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;

import aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId;
import aws.cryptography.mpl.testserver.client.model.CommitmentPolicy;
import aws.cryptography.mpl.testserver.client.model.DecryptMaterialsInput;
import aws.cryptography.mpl.testserver.client.model.EncryptedDataKey;
import aws.cryptography.mpl.testserver.client.model.GetEncryptionMaterialsOutput;
import aws.cryptography.testserver.tests.EncryptionContextInputs;
import java.util.List;
import java.util.Map;

/**
 * Tests that every CMM must pass, from the rules in cmm-interface.md.
 *
 * <p>Every CMM test class implements this interface, so every CMM runs these tests.
 * It works like {@link KeyringContract}: the class puts {@link KeyringFeature} on itself,
 * the annotations here cite only cmm-interface.md,
 * and a CMM whose own spec repeats a rule overrides that one test to add the annotation from its own spec.
 * A CMM that does not follow a rule overrides that test with an empty body and {@link ContractException}.
 *
 * <p>Each test calls GetEncryptionMaterials with {@link #encryptionContext()}.
 * Each DecryptMaterials call sends {@link #encryptionContext()} as the reproduced encryption context,
 * as a caller that knows the encryption context would.
 */
interface CmmContract {

    /** A committing suite with no signing, so the CMM adds nothing to the encryption context. */
    AlgorithmSuiteId CONTRACT_SUITE = AlgorithmSuiteId.ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY;
    AlgorithmSuiteId CONTRACT_SIGNING_SUITE = AlgorithmSuiteId.ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY_ECDSA_P384;
    CommitmentPolicy CONTRACT_POLICY = CommitmentPolicy.ESDK_REQUIRE_ENCRYPT_REQUIRE_DECRYPT;

    /**
     * A CMM that encrypts and decrypts, made with {@code mpl}.
     * The CMMs that two languages make here must decrypt each other's encrypted data keys.
     */
    Cmm workingCmm(Mpl mpl);

    /** An encryption context that the CMM from {@link #workingCmm} accepts. It holds at least one pair. */
    Map<String, String> encryptionContext();

    /** Encrypted data keys that the CMM from {@link #workingCmm} cannot decrypt. */
    List<EncryptedDataKey> edksThatDontMatch();

    /** The DecryptMaterials request for {@code encrypted}, with {@code reproduced} as the reproduced encryption context. */
    private static DecryptMaterialsInput.Builder decryptRequest(Cmm cmm, GetEncryptionMaterialsOutput encrypted,
            Map<String, String> reproduced) {
        return cmm.decryptMaterialsRequest(encrypted, CONTRACT_POLICY)
            .reproducedEncryptionContext(reproduced);
    }

    /** DecryptMaterials in one language gets back the data key that GetEncryptionMaterials made in another. */
    @KeyringTest(pairs = true)
    default void encryptsAndDecrypts(Mpl encryptingMpl, Mpl decryptingMpl) {
        GetEncryptionMaterialsOutput encrypted =
            workingCmm(encryptingMpl).getEncryptionMaterials(encryptionContext(), CONTRACT_POLICY, CONTRACT_SUITE);

        Cmm decryptingCmm = workingCmm(decryptingMpl);
        byte[] decryptedDataKey = bytes(decryptingCmm
            .decryptMaterials(decryptRequest(decryptingCmm, encrypted, encryptionContext()))
            .getPlaintextDataKey());

        //= spec/framework/cmm-interface.md#get-encryption-materials
        //= type=test
        //# - Every encrypted data key in this list MUST correspond to the above plaintext data key.
        assertArrayEquals(bytes(encrypted.getPlaintextDataKey()), decryptedDataKey,
            "DecryptMaterials must get back the data key of the encrypted data keys");
    }

    /** GetEncryptionMaterials for a signing suite returns a data key of the suite's length, an EDK and a signing key. */
    @KeyringTest
    default void returnsValidEncryptionMaterials(Mpl mpl) {
        GetEncryptionMaterialsOutput encrypted =
            workingCmm(mpl).getEncryptionMaterials(encryptionContext(), CONTRACT_POLICY, CONTRACT_SIGNING_SUITE);

        //= spec/framework/cmm-interface.md#get-encryption-materials
        //= type=test
        //# - The plaintext data key length MUST be equal to the [key derivation input length](algorithm-suites.md#key-derivation-input-length).
        assertEquals(32, encrypted.getPlaintextDataKey().remaining(), "an AES-256 suite needs a 32-byte data key");

        //= spec/framework/cmm-interface.md#get-encryption-materials
        //= type=test
        //# - The encrypted data keys list MUST contain at least one encrypted data key.
        assertFalse(encrypted.getEncryptedDataKeys().isEmpty(), "the materials must hold an encrypted data key");

        //= spec/framework/cmm-interface.md#get-encryption-materials
        //= type=test
        //# - If the algorithm suite contains a signing algorithm, the encryption materials returned MUST include the generated signing key.
        assertNotNull(encrypted.getSigningKey(), "a signing suite needs a signing key");
    }

    /** DecryptMaterials fails when no encrypted data key is one that the CMM can decrypt. */
    @KeyringTest
    default void failsWhenNoEdkMatches(Mpl mpl) {
        Cmm cmm = workingCmm(mpl);
        GetEncryptionMaterialsOutput encrypted =
            cmm.getEncryptionMaterials(encryptionContext(), CONTRACT_POLICY, CONTRACT_SUITE);

        //= spec/framework/cmm-interface.md#decrypt-materials
        //= type=test
        //# - The plaintext data key returned MUST correspond with at least one of the encrypted data keys.
        // encrypted data keys from GetEncryptionMaterials: succeeds
        cmm.decryptMaterials(decryptRequest(cmm, encrypted, encryptionContext()));
        // no encrypted data key corresponds to a plaintext data key: fails
        cmm.decryptMaterialsFails(decryptRequest(cmm, encrypted, encryptionContext())
            .encryptedDataKeys(edksThatDontMatch()));
    }

    /** DecryptMaterials fails when the reproduced encryption context has a different value for a key. */
    @KeyringTest
    default void reproducedEncryptionContextValuesMustBeEqual(Mpl mpl) {
        Cmm cmm = workingCmm(mpl);
        GetEncryptionMaterialsOutput encrypted =
            cmm.getEncryptionMaterials(encryptionContext(), CONTRACT_POLICY, CONTRACT_SUITE);

        //= spec/framework/cmm-interface.md#decrypt-materials
        //= type=test
        //# For every key that exists in both [Reproduced Encryption Context](structures.md#encryption-context)
        //# and [Encryption Context](structures.md#encryption-context),
        //# the values MUST be equal or the operation MUST fail.
        // values equal: succeeds
        cmm.decryptMaterials(decryptRequest(cmm, encrypted, encryptionContext()));
        // values not equal: fails
        cmm.decryptMaterialsFails(decryptRequest(cmm, encrypted,
            EncryptionContextInputs.withOneValueChanged(encryptionContext())));
    }
}
