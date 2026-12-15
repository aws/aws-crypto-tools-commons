package aws.cryptography.mpl.testserver.tests;

import static aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId.ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
import static aws.cryptography.mpl.testserver.tests.KeyringAssertions.assertThat;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.INVALID_CIPHERTEXT_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.INVALID_PROVIDER_INFO_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.KMS_CALL_FAILED_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.KMS_ERROR_CODE;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.REJECTED_KMS_REPLY_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.WRONG_REGION_KMS_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.ACCOUNT;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.ALIAS_ARN;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.KEY_ID;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.KMS_KEY_ARN;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.OTHER_KEY_ARN;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.OTHER_REGION;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.REGION;
import static aws.cryptography.mpl.testserver.tests.Materials.bytes;
import static aws.cryptography.mpl.testserver.tests.Materials.dataKeyOfLength;
import static aws.cryptography.mpl.testserver.tests.Materials.withProviderInfo;
import static aws.cryptography.mpl.testserver.tests.MplErrors.INVALID_CONFIGURATION_ERROR;
import static aws.cryptography.mpl.testserver.tests.MplErrors.INVALID_MATERIALS_ERROR;
import static aws.cryptography.mpl.testserver.tests.MplErrors.NO_MATCHING_DATA_KEY_ERROR;
import static org.junit.jupiter.api.Assertions.assertEquals;

import aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId;
import aws.cryptography.mpl.testserver.client.model.DecryptionMaterials;
import aws.cryptography.mpl.testserver.client.model.EncryptedDataKey;
import aws.cryptography.mpl.testserver.client.model.EncryptionMaterials;
import aws.cryptography.mpl.testserver.client.model.KmsClientConfig;
import aws.cryptography.mpl.testserver.client.model.MPLClientError;
import aws.cryptography.mpl.testserver.tests.KeyringAssertions.KmsRequestAssert;
import aws.cryptography.testserver.tests.Example;
import aws.cryptography.testserver.tests.KmsFixtures;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;

/**
 * Tests for the AWS KMS discovery keyring in aws-kms-discovery-keyring.md.
 * This keyring has no KMS key of its own: it decrypts any aws-kms EDK whose key ARN passes its discovery filter.
 * It can't encrypt, so it runs {@link DecryptOnlyKeyringContract} instead of {@link KeyringContract}.
 *
 * <p>Each test runs once for each language, as in {@link AwsKmsKeyringTest}.
 * Most tests give the keyring a KMS client that points at {@link MockKms},
 * so a test can send the keyring a bad Decrypt reply, or check exactly what the keyring asked KMS.
 * Creating a keyring makes no KMS call.
 * The tests that use {@code realKms} call real KMS, and make their EDKs with an AWS KMS keyring.
 * For those, every language's server needs AWS credentials that allow GenerateDataKey and Decrypt on KMS_KEY_ARN.
 */
@KeyringFeature("aws-kms-discovery")
public class AwsKmsDiscoveryKeyringTest implements KeyringTestDefaults, DecryptOnlyKeyringContract {

    private static final String PROVIDER_ID = "aws-kms";
    private static final String HIERARCHY_PROVIDER_ID = "aws-kms-hierarchy";
    /** Too short for an aws-kms-hierarchy EDK, whose ciphertext starts with a salt, an IV and a branch key version. */
    private static final byte[] TOO_SHORT_HIERARCHY_CIPHERTEXT = new byte[1];
    private static final String PARTITION = "aws";
    private static final List<String> GRANT_TOKENS = List.of("grant-token-a", "grant-token-b");

    /** An account that is not KMS_KEY_ARN's. */
    private static final String OTHER_ACCOUNT = "111122223333";
    /** A key ARN like KMS_KEY_ARN, in {@link #OTHER_ACCOUNT}. */
    private static final String OTHER_ACCOUNT_KEY_ARN = keyArn(PARTITION, OTHER_ACCOUNT);

    /** An algorithm suite that does not sign, so the materials hold no verification key. */
    private static final AlgorithmSuiteId ALGORITHM_SUITE = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
    private static final int DATA_KEY_LENGTH = 32;

    /** The data key in a scripted Decrypt reply. */
    private static final byte[] DATA_KEY_FROM_KMS = bytes(DATA_KEY_LENGTH, 1);
    /** The data key in the Decrypt reply that the keyring accepts, after it rejects an earlier reply. */
    private static final byte[] ACCEPTED_DATA_KEY = bytes(DATA_KEY_LENGTH, 2);

    private static final Map<String, String> ENCRYPTION_CONTEXT = Map.of("purpose", "aws-kms-discovery-keyring-test");

    /** A verification key for materials whose algorithm suite does not sign. */
    private static final byte[] VERIFICATION_KEY = bytes(48, 6);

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

    @KeyringTest(name = "the KMS client must be provided {0}")
    void kmsClientMustBeProvided(Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#initialization
        //= type=test
        //# On initialization the caller MUST provide:
        //
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#initialization
        //= type=test
        //# The AWS KMS SDK client MUST NOT be null.

        // AWS KMS SDK client provided: succeeds
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // AWS KMS SDK client null: fails
        mpl.awsKmsDiscoveryKeyring()
            .createFailsWith(INVALID_CONFIGURATION_ERROR)
            .unlessKnownBug("aws-kms-discovery-keyring-accepts-missing-kms-client");
    }

    @KeyringTest(name = "a discovery filter may be provided {0}")
    void discoveryFilterMayBeProvided(Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#initialization
        //= type=test
        //# On initialization the caller MUST provide:

        // optional discovery filter provided: succeeds
        Keyring filtered = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .discoveryFilterPartition(PARTITION)
            .discoveryFilterAccountIds(List.of(ACCOUNT))
            .create();
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        filtered.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // optional discovery filter not provided: succeeds
        Keyring unfiltered = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        unfiltered.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));
    }

    static List<Example<List<String>>> validGrantTokenLists() {
        return KmsFixtures.validGrantTokenLists();
    }

    @KeyringTest(name = "grant tokens may be provided {0} {1}", inputs = "validGrantTokenLists")
    void grantTokensMayBeProvided(Example<List<String>> grantTokens, Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#initialization
        //= type=test
        //# On initialization the caller MUST provide:

        // optional list of AWS KMS grant tokens provided: succeeds
        Keyring withGrantTokens = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .grantTokens(grantTokens.value())
            .create();
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        withGrantTokens.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // optional list of AWS KMS grant tokens not provided: succeeds
        Keyring withoutGrantTokens = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        withoutGrantTokens.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));
    }

    static List<Example<List<String>>> invalidGrantTokenLists() {
        return KmsFixtures.invalidGrantTokenLists();
    }

    /** No spec rule asks for this check. The reference makes it, so the test keeps every language the same. */
    @KeyringTest(name = "grant tokens must be valid {0} {1}", inputs = "invalidGrantTokenLists")
    void grantTokensMustBeValid(Example<List<String>> grantTokens, Mpl mpl, MockKms mockKms) {
        // valid grant tokens: succeeds
        mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .grantTokens(GRANT_TOKENS)
            .create();

        // invalid grant tokens: fails
        mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .grantTokens(grantTokens.value())
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    /** No spec rule asks for these checks. The reference makes them, so the test keeps every language the same. */
    @KeyringTest(name = "a discovery filter must have accounts and a partition {0}")
    void discoveryFilterMustHaveAccountsAndPartition(Mpl mpl, MockKms mockKms) {
        // discovery filter with an account and a partition: succeeds
        mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .discoveryFilterPartition(PARTITION)
            .discoveryFilterAccountIds(List.of(ACCOUNT))
            .create();

        // discovery filter with no accounts: fails
        mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .discoveryFilterPartition(PARTITION)
            .discoveryFilterAccountIds(List.of())
            .createFailsWith(INVALID_CONFIGURATION_ERROR);

        // discovery filter with an empty account: fails
        mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .discoveryFilterPartition(PARTITION)
            .discoveryFilterAccountIds(List.of(ACCOUNT, ""))
            .createFailsWith(INVALID_CONFIGURATION_ERROR);

        // discovery filter with an empty partition: fails
        mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .discoveryFilterPartition("")
            .discoveryFilterAccountIds(List.of(ACCOUNT))
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    // -----------------------------------------------------------------------
    // Checks every keyring that only decrypts must pass
    //
    // DecryptOnlyKeyringContract holds three tests from keyring-interface.md:
    // decryptsADataKey, rejectsDecryptionMaterialsThatHaveADataKey and failsWhenNoEdkMatches.
    // This class implements DecryptOnlyKeyringContract, so JUnit runs those three tests for this keyring too.
    // This class gives them a keyring on MockKms, the EDKs it decrypts, and EDKs it must skip.
    // It overrides two of the tests only to add the rules from aws-kms-discovery-keyring.md.
    // -----------------------------------------------------------------------

    /**
     * The MockKms behind the keyring that {@link #workingKeyring} gives the {@link DecryptOnlyKeyringContract} tests.
     * Those tests only get the keyring, so this class starts the MockKms and closes it after each test.
     */
    private MockKms contractMockKms;

    /**
     * A keyring whose discovery filter allows KMS_KEY_ARN's account, on MockKms.
     * MockKms has the Decrypt replies that any one {@link DecryptOnlyKeyringContract} test needs:
     * <ul>
     *   <li>The OnDecrypt that shows the keyring decrypts {@link #decryptableEdks}.
     *   <li>A second reply for KMS_KEY_ARN, for a keyring that wrongly sends KMS an EDK it should not.
     *       That call then succeeds, so a test that expects OnDecrypt to fail catches it.
     *   <li>A reply for the other account's key, for the same reason.
     * </ul>
     * No test uses every reply, and a reply that is never used does no harm.
     */
    @Override
    public Keyring workingKeyring(Mpl mpl) {
        if (contractMockKms == null) {
            contractMockKms = new MockKms();
        }
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(contractMockKms.client())
            .discoveryFilterPartition(PARTITION)
            .discoveryFilterAccountIds(List.of(ACCOUNT))
            .create();
        contractMockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        contractMockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        contractMockKms.nextDecryptReturns(OTHER_ACCOUNT_KEY_ARN, DATA_KEY_FROM_KMS);
        return keyring;
    }

    @Override
    public List<EncryptedDataKey> decryptableEdks() {
        return List.of(edk(1));
    }

    @Override
    public byte[] dataKeyInDecryptableEdks() {
        return DATA_KEY_FROM_KMS;
    }

    /** One EDK for another provider, and one for a key in an account that the discovery filter does not allow. */
    @Override
    public List<EncryptedDataKey> edksThatDontMatch() {
        return List.of(
            edk(1).toBuilder().keyProviderId("raw-aes").build(),
            edkFor(OTHER_ACCOUNT_KEY_ARN, 2));
    }

    @AfterEach
    void stopContractMockKms() {
        if (contractMockKms != null) {
            contractMockKms.close();
        }
    }

    /** The DecryptOnlyKeyringContract test runs OnDecrypt on new materials and checks the data key it gets. */
    @Override
    @KeyringTest
    public void decryptsADataKey(Mpl mpl) {
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#interface
        //= type=test
        //# MUST implement that [AWS Encryption SDK Keyring interface](../keyring-interface.md#interface)
        //
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# OnDecrypt MUST take [decryption materials](../structures.md#decryption-materials) and
        //# a list of [encrypted data keys](../structures.md#encrypted-data-key) as input.
        DecryptOnlyKeyringContract.super.decryptsADataKey(mpl);
    }

    /**
     * The DecryptOnlyKeyringContract test shows that OnDecrypt decrypts the EDKs.
     * It then runs OnDecrypt on the same EDKs with materials that already hold a data key, which must fail.
     * No spec rule says when it fails. The reference fails before it calls KMS, so the test checks that too.
     */
    @Override
    @KeyringTest
    public void rejectsDecryptionMaterialsThatHaveADataKey(Mpl mpl) {
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# If the [decryption materials](../structures.md#decryption-materials) already contained a valid plaintext data key,
        //# they keyring MUST fail and MUST NOT modify the [decryption materials](../structures.md#decryption-materials).
        DecryptOnlyKeyringContract.super.rejectsDecryptionMaterialsThatHaveADataKey(mpl);

        // decryption materials already contained a valid plaintext data key: no Decrypt call sent
        assertEquals(1, contractMockKms.decryptCalls().size(), "only the first OnDecrypt sends Decrypt");
    }

    // -----------------------------------------------------------------------
    // OnEncrypt
    // -----------------------------------------------------------------------

    /** OnDecrypt first succeeds, so the OnEncrypt failures can't come from a keyring that does not work. */
    @KeyringTest(name = "OnEncrypt must fail {0}")
    void onEncryptMustFail(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        // OnDecrypt: succeeds
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#onencrypt
        //= type=test
        //# This function MUST fail.

        // OnEncrypt without a plaintext data key: fails
        keyring.onEncryptFails(mpl.newEncryptionMaterials());

        // OnEncrypt with a plaintext data key: fails
        keyring.onEncryptFails(Materials.materialsWithDataKey(mpl.newEncryptionMaterials(), DATA_KEY_FROM_KMS));
    }

    // -----------------------------------------------------------------------
    // OnDecrypt: which EDKs match
    // -----------------------------------------------------------------------

    static List<Example<String>> otherProviderIds() {
        return KmsFixtures.otherProviderIds();
    }

    /**
     * An EDK for another provider, then an aws-kms EDK.
     * Only the second one may reach KMS.
     * MockKms has one reply, so a keyring that sent both would see its second call fail.
     */
    @KeyringTest(name = "the provider ID must match aws-kms, not {0} {1}", inputs = "otherProviderIds")
    void providerIdMustMatchAwsKms(Example<String> providerId, Mpl mpl, MockKms mockKms) {
        EncryptedDataKey other = edk(1).toBuilder().keyProviderId(providerId.value()).build();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# The set of encrypted data keys MUST first be filtered to match this keyring’s configuration.
        //
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - Its provider ID MUST exactly match the value “aws-kms”.

        // first encrypted data key's provider ID does not match "aws-kms", second's does: succeeds
        assertOnlyMatchingEdkSentToKms(mpl, mockKms, other);
    }

    /**
     * An aws-kms-hierarchy EDK whose ciphertext is too short to be a hierarchy EDK.
     * With no aws-kms EDK beside it, the reference fails while it writes the error that no EDK matched.
     * That error differs from the usual one, so the failing side checks only that OnDecrypt fails.
     */
    @KeyringTest(name = "the provider ID must match aws-kms, not aws-kms-hierarchy {0}")
    void providerIdMustMatchAwsKmsNotHierarchy(Mpl mpl, MockKms mockKms) {
        EncryptedDataKey hierarchy = edk(1).toBuilder()
            .keyProviderId(HIERARCHY_PROVIDER_ID)
            .ciphertext(ByteBuffer.wrap(TOO_SHORT_HIERARCHY_CIPHERTEXT))
            .build();
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - Its provider ID MUST exactly match the value “aws-kms”.

        // first encrypted data key's provider ID does not match "aws-kms", second's does: succeeds
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        keyring.onDecryptGetsDataKey(mpl.newDecryptionMaterials(), List.of(hierarchy, edk(2)), DATA_KEY_FROM_KMS);
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(2));

        // provider ID does not match "aws-kms": fails
        // This reply lets a keyring that sends the EDK to KMS decrypt it, so the test catches it.
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecryptFails(mpl.newDecryptionMaterials(), List.of(hierarchy));
    }

    static List<Example<byte[]>> nonArnProviderInfos() {
        return KmsFixtures.nonArnProviderInfos(KMS_KEY_ARN);
    }

    /**
     * An EDK for another provider, whose provider info is not a KMS ARN, as another provider's often is not.
     * The keyring must skip it for its provider ID, whatever its provider info.
     * MockKms has a Decrypt reply ready, so a keyring that sent the EDK to KMS would decrypt it.
     */
    @KeyringTest(
        name = "the provider ID must match aws-kms, even when the provider info is {0} {1}",
        inputs = "nonArnProviderInfos")
    void providerIdMustMatchAwsKmsWhateverTheProviderInfo(Example<byte[]> info, Mpl mpl, MockKms mockKms) {
        EncryptedDataKey other = withProviderInfo(edk(1).toBuilder().keyProviderId("raw-aes").build(), info.value());
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - Its provider ID MUST exactly match the value “aws-kms”.

        // first encrypted data key's provider ID does not match "aws-kms", second's does: succeeds
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        keyring.onDecryptGetsDataKey(mpl.newDecryptionMaterials(), List.of(other, edk(2)), DATA_KEY_FROM_KMS)
            .unlessKnownBug("aws-kms-discovery-keyring-checks-provider-info-before-provider-id");
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(2));

        // provider ID does not match "aws-kms": fails
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(other), NO_MATCHING_DATA_KEY_ERROR);
    }

    @KeyringTest(name = "the provider info must be a key ARN, not {0} {1}", inputs = "nonArnProviderInfos")
    void providerInfoMustBeKeyArn(Example<byte[]> info, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - The provider info MUST be a [valid AWS KMS ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn) with a resource type of `key` or OnDecrypt MUST fail.

        // provider info is a valid AWS KMS ARN with a resource type of `key`: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // provider info is not a valid AWS KMS ARN: fails
        // This reply lets a keyring that skips the bad EDK decrypt EDK 2, so the test catches it.
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(),
            List.of(withProviderInfo(edk(1), info.value()), edk(2)), INVALID_PROVIDER_INFO_ERROR);
    }

    @KeyringTest(name = "the provider info must not be an alias ARN {0}")
    void providerInfoMustNotBeAliasArn(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - The provider info MUST be a [valid AWS KMS ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn) with a resource type of `key` or OnDecrypt MUST fail.

        // provider info is a valid AWS KMS ARN with a resource type of `key`: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // provider info resource type is not `key`: fails
        // These replies let a keyring that skips the alias EDK, or sends it to KMS, decrypt EDK 2, so the test catches it.
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(),
            List.of(withProviderInfo(edk(1), ALIAS_ARN.getBytes(StandardCharsets.UTF_8)), edk(2)),
            INVALID_PROVIDER_INFO_ERROR);
    }

    static List<Example<String>> otherPartitions() {
        return KmsFixtures.otherPartitions(KMS_KEY_ARN);
    }

    @KeyringTest(name = "the discovery filter partition must match, not {0} {1}", inputs = "otherPartitions")
    void discoveryFilterPartitionMustMatch(Example<String> partition, Mpl mpl, MockKms mockKms) {
        String otherPartitionKeyArn = keyArn(partition.value(), ACCOUNT);
        EncryptedDataKey other = edkFor(otherPartitionKeyArn, 1);
        Keyring filtered = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .discoveryFilterPartition(PARTITION)
            .discoveryFilterAccountIds(List.of(ACCOUNT))
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - If a discovery filter is configured, its partition and the provider info partition MUST match.

        // discovery filter configured, first encrypted data key's provider info partition does not match, second's does: succeeds
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = filtered.onDecrypt(mpl.newDecryptionMaterials(), List.of(other, edk(2)));
        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(2));

        // discovery filter not configured: succeeds
        Keyring unfiltered = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturns(otherPartitionKeyArn, DATA_KEY_FROM_KMS);
        assertThat(unfiltered.onDecrypt(mpl.newDecryptionMaterials(), List.of(other))).hasDataKey(DATA_KEY_FROM_KMS);

        // discovery filter configured, provider info partition does not match: fails
        // This reply lets a keyring that sends the EDK to KMS decrypt it, so the test catches it.
        // It comes last, because a keyring that is right leaves this reply unused.
        mockKms.nextDecryptReturnsDataKeyFor(otherPartitionKeyArn);
        filtered.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(other), NO_MATCHING_DATA_KEY_ERROR);
    }

    static List<Example<List<String>>> accountListsWithAccount() {
        return KmsFixtures.accountListsWithAccount(KMS_KEY_ARN);
    }

    @KeyringTest(
        name = "the discovery filter accounts must contain the provider info account, as {0} does {1}",
        inputs = "accountListsWithAccount")
    void discoveryFilterAccountsMustContainAccount(Example<List<String>> accounts, Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - If a discovery filter is configured, its set of accounts MUST contain the provider info account.

        // discovery filter configured, its set of accounts contains the provider info account: succeeds
        Keyring filtered = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .discoveryFilterPartition(PARTITION)
            .discoveryFilterAccountIds(accounts.value())
            .create();
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        unlessFilterOfManyAccountsBug(
            filtered.onDecryptGetsDataKey(mpl.newDecryptionMaterials(), List.of(edk(1)), DATA_KEY_FROM_KMS),
            accounts.value());

        // discovery filter not configured: succeeds
        Keyring unfiltered = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturns(OTHER_ACCOUNT_KEY_ARN, DATA_KEY_FROM_KMS);
        assertThat(unfiltered.onDecrypt(mpl.newDecryptionMaterials(), List.of(edkFor(OTHER_ACCOUNT_KEY_ARN, 1))))
            .hasDataKey(DATA_KEY_FROM_KMS);
    }

    static List<Example<List<String>>> accountListsWithoutAccount() {
        return KmsFixtures.accountListsWithoutAccount(KMS_KEY_ARN);
    }

    /** The second EDK's key is in the first account of the list, so the filter allows it. */
    @KeyringTest(
        name = "the discovery filter accounts must contain the provider info account, and {0} does not {1}",
        inputs = "accountListsWithoutAccount")
    void discoveryFilterAccountsMustNotMatchOtherAccounts(
            Example<List<String>> accounts, Mpl mpl, MockKms mockKms) {
        String allowedKeyArn = keyArn(PARTITION, accounts.value().get(0));
        EncryptedDataKey allowed = edkFor(allowedKeyArn, 2);
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .discoveryFilterPartition(PARTITION)
            .discoveryFilterAccountIds(accounts.value())
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - If a discovery filter is configured, its set of accounts MUST contain the provider info account.

        // its set of accounts does not contain the first encrypted data key's provider info account, contains the second's: succeeds
        mockKms.nextDecryptReturns(allowedKeyArn, DATA_KEY_FROM_KMS);
        unlessFilterOfManyAccountsBug(
            keyring.onDecryptGetsDataKey(mpl.newDecryptionMaterials(), List.of(edk(1), allowed), DATA_KEY_FROM_KMS),
            accounts.value());
        assertThat(mockKms.decryptCalls()).sentInOrder(allowed);

        // its set of accounts does not contain the provider info account: fails
        // This reply lets a keyring that sends the EDK to KMS decrypt it, so the test catches it.
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(edk(1)), NO_MATCHING_DATA_KEY_ERROR);
    }

    static List<Example<Integer>> invalidCiphertextLengths() {
        return KmsFixtures.invalidCiphertextLengths();
    }

    /**
     * No spec rule asks for this check. The reference makes it, so the test keeps every language the same.
     * MockKms has a Decrypt reply ready, so a keyring that sent the bad ciphertext to KMS would decrypt it.
     */
    @KeyringTest(
        name = "an EDK ciphertext must be 1 to 6144 bytes, not {0} bytes {1}",
        inputs = "invalidCiphertextLengths")
    void edkCiphertextMustBeValidLength(Example<Integer> length, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();
        EncryptedDataKey badCiphertext = edk(1).toBuilder()
            .ciphertext(ByteBuffer.wrap(bytes(length.value(), 1)))
            .build();

        // first encrypted data key's ciphertext is not 1 to 6144 bytes, second's is: succeeds
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(badCiphertext, edk(2)));
        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(2));

        // encrypted data key's ciphertext is not 1 to 6144 bytes: fails
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(badCiphertext), INVALID_CIPHERTEXT_ERROR);
    }

    /** Key ARNs that pass the filter but are not KMS key identifiers: KMS takes at most 2048 ASCII characters. */
    static List<Example<String>> keyArnsKmsDoesNotTake() {
        return List.of(
            new Example<>("2049 characters", keyArnOfLength(2049)),
            new Example<>("non-ASCII character", KMS_KEY_ARN.substring(0, KMS_KEY_ARN.length() - 1) + "\u00e9"));
    }

    /**
     * No spec rule asks for this check. The reference makes it, so the test keeps every language the same.
     * MockKms has one reply, so a keyring that sent both EDKs would see its second call fail.
     */
    @KeyringTest(name = "the provider info must be a key ARN that KMS takes, not {0} {1}", inputs = "keyArnsKmsDoesNotTake")
    void providerInfoMustBeKeyArnKmsTakes(Example<String> keyArn, Mpl mpl, MockKms mockKms) {
        // first encrypted data key's provider info is not a key ARN that KMS takes, second's is: succeeds
        assertOnlyMatchingEdkSentToKms(mpl, mockKms, edkFor(keyArn.value(), 1));
    }

    /** No spec rule asks for this check. The reference makes it, so the test keeps every language the same. */
    @KeyringTest(name = "the provider info must be a key ARN of at most 2048 characters {0}")
    void providerInfoMustBeKeyArnOfAtMost2048Characters(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        // encrypted data key's provider info is a key ARN of 2048 characters: succeeds
        String longestKeyArn = keyArnOfLength(2048);
        mockKms.nextDecryptReturns(longestKeyArn, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(edkFor(longestKeyArn, 1)));
        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);

        // encrypted data key's provider info is a key ARN of 2049 characters: fails
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(),
            List.of(edkFor(keyArnOfLength(2049), 2)), INVALID_PROVIDER_INFO_ERROR);
        assertEquals(1, mockKms.decryptCalls().size(), "no Decrypt call for the 2049-character key ARN");
    }

    // -----------------------------------------------------------------------
    // OnDecrypt: the Decrypt calls
    // -----------------------------------------------------------------------

    @KeyringTest(name = "OnDecrypt attempts each EDK one at a time {0}")
    void onDecryptAttemptsEachEdkOneAtATime(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        // first encrypted data key's Decrypt fails, second's succeeds: succeeds
        mockKms.nextDecryptFailsWith(KMS_ERROR_CODE);
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(edk(1), edk(2)));

        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# For each encrypted data key in the filtered set, one at a time, the OnDecrypt MUST attempt to decrypt the data key.
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(1), edk(2));
    }

    /**
     * The EDK's provider info is a key in another account than KMS_KEY_ARN's,
     * so the request's KeyId can only come from the provider info.
     */
    @KeyringTest(name = "Decrypt request {0}")
    void decryptRequest(Mpl mpl, MockKms mockKms) {
        // Decrypt request: sent
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .grantTokens(GRANT_TOKENS)
            .create();
        EncryptedDataKey edk = edkFor(OTHER_ACCOUNT_KEY_ARN, 1);
        mockKms.nextDecryptReturnsDataKeyFor(OTHER_ACCOUNT_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk));

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# When calling [AWS KMS Decrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html), the keyring MUST call with a request constructed as follows:
        KmsRequestAssert request = assertThat(mockKms.decryptCalls()).onlyOneCall();
        // `KeyId`: The AWS KMS ARN from the provider info
        request.sentKeyId(OTHER_ACCOUNT_KEY_ARN);
        // `CiphertextBlob`: The encrypted data key ciphertext
        request.sentCiphertext(bytes(edk.getCiphertext()));
        // `EncryptionContext`: The encryption context included in the input decryption materials
        request.sentEncryptionContext(ENCRYPTION_CONTEXT);
        // `GrantTokens`: this keyring's grant tokens
        request.sentGrantTokens(GRANT_TOKENS);
    }

    @KeyringTest(name = "the Decrypt reply KeyId must equal the provider info {0}")
    void decryptReplyKeyIdMustEqualProviderInfo(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - The `KeyId` field in the response MUST equal the AWS KMS ARN from the provider info
        //
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# If the response does not satisfy these requirements
        //# then an error is collected and the next encrypted data key in the filtered set MUST be attempted.

        // first Decrypt response `KeyId` does not equal, second does: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(OTHER_KEY_ARN);
        mockKms.nextDecryptReturns(KMS_KEY_ARN, ACCEPTED_DATA_KEY);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(edk(1), edk(2)));
        assertThat(decrypted).hasDataKey(ACCEPTED_DATA_KEY);
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(1), edk(2));

        // Decrypt response `KeyId` does not equal: fails
        mockKms.nextDecryptReturnsDataKeyFor(OTHER_KEY_ARN);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(edk(1)), REJECTED_KMS_REPLY_ERROR);
    }

    /** The KMS model lets a reply leave out KeyId, so a keyring must check that it is there. */
    @KeyringTest(name = "the Decrypt reply must have a KeyId {0}")
    void decryptReplyMustHaveKeyId(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - The `KeyId` field in the response MUST equal the AWS KMS ARN from the provider info

        // Decrypt response `KeyId` equals: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // Decrypt response has no `KeyId`: fails
        mockKms.nextDecryptReturnsNoKeyId();
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(edk(1)), REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(name = "the Decrypt reply plaintext length must match the suite {0}")
    void decryptReplyPlaintextLengthMustMatchSuite(Mpl mpl, MockKms mockKms) {
        byte[] halfLengthPlaintext = dataKeyOfLength(DATA_KEY_LENGTH / 2);
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - The length of the response’s `Plaintext` MUST equal the [key derivation input length](../algorithm-suites.md#key-derivation-input-length)
        //# specified by the [algorithm suite](../algorithm-suites.md) included in the input [decryption materials](../structures.md#decryption-materials).
        //
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# If the response does not satisfy these requirements
        //# then an error is collected and the next encrypted data key in the filtered set MUST be attempted.

        // first Decrypt response `Plaintext` length does not equal, second does: succeeds
        mockKms.nextDecryptReturns(KMS_KEY_ARN, halfLengthPlaintext);
        mockKms.nextDecryptReturns(KMS_KEY_ARN, ACCEPTED_DATA_KEY);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(edk(1), edk(2)));
        assertThat(decrypted).hasDataKey(ACCEPTED_DATA_KEY);
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(1), edk(2));

        // Decrypt response `Plaintext` length does not equal: fails
        mockKms.nextDecryptReturns(KMS_KEY_ARN, halfLengthPlaintext);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(edk(1)), REJECTED_KMS_REPLY_ERROR);
    }

    /** The KMS model lets a reply leave out Plaintext, so a keyring must check that it is there. */
    @KeyringTest(name = "the Decrypt reply must have a Plaintext {0}")
    void decryptReplyMustHavePlaintext(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - The length of the response’s `Plaintext` MUST equal the [key derivation input length](../algorithm-suites.md#key-derivation-input-length)
        //# specified by the [algorithm suite](../algorithm-suites.md) included in the input [decryption materials](../structures.md#decryption-materials).

        // Decrypt response `Plaintext` length equals: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // Decrypt response has no `Plaintext`: fails
        mockKms.nextDecryptReturnsNoPlaintextFor(KMS_KEY_ARN);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(edk(1)), REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(name = "OnDecrypt sets the Plaintext and returns immediately {0}")
    void onDecryptReturnsImmediately(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        // first encrypted data key's Decrypt response satisfies these requirements: succeeds
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(edk(1), edk(2)));

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# If the response does satisfy these requirements then OnDecrypt MUST do the following with the response:
        // set the plaintext data key as the response `Plaintext`
        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);
        // immediately return
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(1));
    }

    @KeyringTest(name = "OnDecrypt yields all the collected errors {0}")
    void onDecryptYieldsAllCollectedErrors(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        // decrypt an encrypted data key: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // fails to successfully decrypt any encrypted data key: fails
        mockKms.nextDecryptFailsWith(KMS_ERROR_CODE);
        mockKms.nextDecryptFailsWith(KMS_ERROR_CODE);
        mockKms.nextDecryptFailsWith(KMS_ERROR_CODE);
        MPLClientError error = keyring.onDecryptFailsWith(
            mpl.newDecryptionMaterials(), List.of(edk(1), edk(2), edk(3)), KMS_CALL_FAILED_ERROR).error();
        assertEquals(4, mockKms.decryptCalls().size());
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# If OnDecrypt fails to successfully decrypt any [encrypted data key](../structures.md#encrypted-data-key),
        //# then it MUST yield an error that includes all collected errors.
        assertEquals(3, error.getCollectedErrors().size(), "one collected error per EDK tried");
    }

    /**
     * No spec rule asks the keyring to check the materials it is given.
     * The reference rejects them before it tries any EDK, so the test keeps every language the same.
     */
    @KeyringTest(name = "OnDecrypt rejects a verification key that the suite does not use {0}")
    void onDecryptRejectsVerificationKeyForSuiteThatDoesNotSign(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();

        // no verification key: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // verification key does not fit the algorithm suite: fails
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        DecryptionMaterials withVerificationKey = mpl.newDecryptionMaterials().toBuilder()
            .verificationKey(ByteBuffer.wrap(VERIFICATION_KEY))
            .build();
        keyring.onDecryptFailsWith(withVerificationKey, List.of(edk(1)), INVALID_MATERIALS_ERROR);
    }

    // -----------------------------------------------------------------------
    // With real KMS
    //
    // An AWS KMS keyring for KMS_KEY_ARN, which is a us-west-2 key, makes the EDKs.
    // A us-east-2 KMS client cannot use a us-west-2 key.
    // So a discovery keyring with a us-east-2 client fails only if it sends Decrypt through that client.
    // -----------------------------------------------------------------------

    @UsesRealKms
    @KeyringTest(feature = {"aws-kms-discovery", "aws-kms"}, name = "Decrypt uses the configured client {0}")
    void decryptUsesConfiguredClient(Mpl mpl) {
        List<EncryptedDataKey> edks = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(realKms(REGION))
            .create()
            .onEncrypt(mpl.newEncryptionMaterials())
            .getEncryptedDataKeys();
        Keyring usWest2Keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(realKms(REGION))
            .create();
        Keyring usEast2Keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(realKms(OTHER_REGION))
            .create();

        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# To attempt to decrypt a particular [encrypted data key](../structures.md#encrypted-data-key),
        //# OnDecrypt MUST call [AWS KMS Decrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html) with the configured AWS KMS client.

        // configured AWS KMS client can use the key: succeeds
        usWest2Keyring.onDecrypt(mpl.newDecryptionMaterials(), edks);

        // configured AWS KMS client cannot use the key: fails
        usEast2Keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), edks, WRONG_REGION_KMS_ERROR);
    }

    @UsesRealKms
    @KeyringTest(
        feature = {"aws-kms-discovery", "aws-kms"},
        name = "one language's AWS KMS keyring encrypts and another's discovery keyring decrypts with real KMS {0}",
        pairs = true)
    void roundTripWithRealKms(Mpl encryptingMpl, Mpl decryptingMpl) {
        // one language encrypts, another language decrypts: succeeds
        EncryptionMaterials encrypted = encryptingMpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(realKms(REGION))
            .create()
            .onEncrypt(encryptingMpl.newEncryptionMaterials());
        Keyring decryptingKeyring = decryptingMpl.awsKmsDiscoveryKeyring()
            .kmsClient(realKms(REGION))
            .discoveryFilterPartition(PARTITION)
            .discoveryFilterAccountIds(List.of(ACCOUNT))
            .create();
        DecryptionMaterials decrypted = decryptingKeyring.onDecrypt(
            decryptingMpl.newDecryptionMaterials(), encrypted.getEncryptedDataKeys());

        assertThat(decrypted).hasDataKey(bytes(encrypted.getPlaintextDataKey()));
    }

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------

    /**
     * An aws-kms EDK for KMS_KEY_ARN.
     * Each {@code seed} gives a different ciphertext, so the tests can tell EDKs apart.
     */
    private static EncryptedDataKey edk(int seed) {
        return edkFor(KMS_KEY_ARN, seed);
    }

    /** An aws-kms EDK whose provider info is {@code keyArn}. */
    private static EncryptedDataKey edkFor(String keyArn, int seed) {
        return Materials.edk(PROVIDER_ID, keyArn, seed);
    }

    /** {@code other}, then an EDK for KMS_KEY_ARN: OnDecrypt succeeds and sends only the second one to KMS. */
    private static void assertOnlyMatchingEdkSentToKms(Mpl mpl, MockKms mockKms, EncryptedDataKey other) {
        Keyring keyring = mpl.awsKmsDiscoveryKeyring()
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(other, edk(2)));
        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(2));
    }

    /**
     * Mark {@code check} with the known bug where a discovery filter matches only when it holds one account.
     * That bug shows only when {@code accounts} has more than one account, so only then is the check marked.
     * An unmarked check that failed fails the test at the next MPL call, or when the test ends.
     */
    private static void unlessFilterOfManyAccountsBug(FailureCheck check, List<String> accounts) {
        if (accounts.size() > 1) {
            check.unlessKnownBug("aws-kms-discovery-keyring-matches-only-a-filter-of-one-account");
        }
    }

    /** KMS_KEY_ARN's key, in {@code partition} and {@code account}. */
    private static String keyArn(String partition, String account) {
        return "arn:" + partition + ":kms:" + REGION + ":" + account + ":key/" + KEY_ID;
    }

    /** A key ARN in KMS_KEY_ARN's account and Region, with a key ID that makes it {@code length} characters. */
    private static String keyArnOfLength(int length) {
        String prefix = "arn:" + PARTITION + ":kms:" + REGION + ":" + ACCOUNT + ":key/";
        return prefix + "a".repeat(length - prefix.length());
    }

    /** A KMS client that calls real KMS in {@code region}. */
    private static KmsClientConfig realKms(String region) {
        return KmsClientConfig.builder().region(region).build();
    }
}
