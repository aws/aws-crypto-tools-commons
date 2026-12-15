package aws.cryptography.mpl.testserver.tests;

import static aws.cryptography.mpl.testserver.tests.KeyringAssertions.assertThat;
import static aws.cryptography.mpl.testserver.tests.Materials.materialsWithDataKey;
import static aws.cryptography.mpl.testserver.tests.MplErrors.INVALID_MATERIALS_ERROR;
import static aws.cryptography.mpl.testserver.tests.MplErrors.NO_MATCHING_DATA_KEY_ERROR;

import aws.cryptography.mpl.testserver.client.model.DecryptionMaterials;
import aws.cryptography.mpl.testserver.client.model.EncryptedDataKey;
import java.util.List;

/**
 * Tests that every keyring that only decrypts must pass, from the OnDecrypt rules in keyring-interface.md.
 *
 * <p>A keyring that only decrypts, such as the AWS KMS discovery keyring, fails every OnEncrypt.
 * So it can't make its own EDKs, as the {@link KeyringContract} tests do.
 * Instead, the test class gives the EDKs that its keyring decrypts, and the data key in them.
 *
 * <p>Every test class for such a keyring implements this interface, so every such keyring runs these tests.
 * The rest works as in {@link KeyringContract}: the class's {@link KeyringFeature} picks the feature,
 * an override adds the annotation from the keyring's own spec,
 * and an override with {@link ContractException} skips a rule that the keyring does not follow.
 */
interface DecryptOnlyKeyringContract {

    /** A keyring, made with {@code mpl}, that decrypts {@link #decryptableEdks}. */
    Keyring workingKeyring(Mpl mpl);

    /** EDKs that the keyring from {@link #workingKeyring} decrypts. */
    List<EncryptedDataKey> decryptableEdks();

    /** The data key in {@link #decryptableEdks}. */
    byte[] dataKeyInDecryptableEdks();

    /** EDKs that the keyring from {@link #workingKeyring} cannot decrypt, such as EDKs for another provider. */
    List<EncryptedDataKey> edksThatDontMatch();

    /** OnDecrypt on new materials gets the data key from the EDKs. */
    @KeyringTest
    default void decryptsADataKey(Mpl mpl) {
        DecryptionMaterials decrypted = workingKeyring(mpl).onDecrypt(mpl.newDecryptionMaterials(), decryptableEdks());

        //= spec/framework/keyring-interface.md#decrypt-data-key
        //= type=test
        //# If the [decryption materials](structures.md#decryption-materials) do not include a plaintext data key,
        //# OnDecrypt MUST decrypt a data key.
        assertThat(decrypted).hasDataKey(dataKeyInDecryptableEdks());
    }

    /**
     * OnDecrypt fails on materials that already hold a data key.
     * OnDecrypt first succeeds with the same EDKs on new materials.
     * So the failure can only come from the data key in the materials.
     */
    @KeyringTest
    default void rejectsDecryptionMaterialsThatHaveADataKey(Mpl mpl) {
        Keyring keyring = workingKeyring(mpl);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), decryptableEdks());

        DecryptionMaterials withDataKey = materialsWithDataKey(mpl.newDecryptionMaterials(), dataKeyInDecryptableEdks());
        //= spec/framework/keyring-interface.md#ondecrypt
        //= type=test
        //# If the decryption materials already contain a plaintext data key,
        //# the keyring MUST fail
        //# and MUST NOT modify the [decryption materials](structures.md#decryption-materials).
        keyring.onDecryptFailsWith(withDataKey, decryptableEdks(), INVALID_MATERIALS_ERROR);
    }

    /**
     * OnDecrypt fails when none of the {@link #edksThatDontMatch} EDKs is for this keyring.
     * OnDecrypt first succeeds with {@link #decryptableEdks}, which shows the keyring can decrypt at all.
     */
    @KeyringTest
    default void failsWhenNoEdkMatches(Mpl mpl) {
        Keyring keyring = workingKeyring(mpl);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), decryptableEdks());

        //= spec/framework/keyring-interface.md#decrypt-data-key
        //= type=test
        //# If the keyring is unable to get any plaintext data key using the input [encrypted data keys](structures.md#encrypted-data-key),
        //# the keyring MUST NOT not update the [decryption materials](structures.md#decryption-materials) and MUST return failure.
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), edksThatDontMatch(), NO_MATCHING_DATA_KEY_ERROR);
    }
}
