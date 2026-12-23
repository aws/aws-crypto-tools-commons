package aws.cryptography.mpl.testserver.tests;

import static aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId.ALG_AES_128_GCM_IV12_TAG16_NO_KDF;
import static aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId.ALG_AES_192_GCM_IV12_TAG16_NO_KDF;
import static aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId.ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.INVALID_CIPHERTEXT_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.INVALID_PROVIDER_INFO_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.KMS_CALL_FAILED_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.KMS_ERROR_CODE;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.KMS_KEY_ID_NOT_KEY_ARN_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.REJECTED_KMS_REPLY_ERROR;
import static aws.cryptography.mpl.testserver.tests.KmsErrors.WRONG_REGION_KMS_ERROR;
import static aws.cryptography.mpl.testserver.tests.KeyringAssertions.assertThat;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.ALIAS_ARN;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.KMS_KEY_ARN;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.OTHER_KEY_ARN;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.OTHER_REGION;
import static aws.cryptography.mpl.testserver.tests.KmsKeys.REGION;
import static aws.cryptography.mpl.testserver.tests.Materials.bytes;
import static aws.cryptography.mpl.testserver.tests.Materials.dataKeyOfLength;
import static aws.cryptography.mpl.testserver.tests.Materials.materialsWithDataKey;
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
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;

/**
 * Tests for the AWS KMS keyring in aws-kms-keyring.md.
 * This is the keyring for one KMS key, not the discovery or multi-Region (MRK) keyrings.
 *
 * <p>Each test runs once for each language.
 * The test sends keyring calls, such as OnEncrypt, to that language's MPL.
 * Each language has a small server that receives the calls over HTTP and passes them to its MPL.
 *
 * <p>Most tests give the keyring a KMS client that points at {@link MockKms}.
 * MockKms sends back the replies that the test set up, and records each request.
 * So a test can send the keyring a bad reply, or check exactly what the keyring asked KMS.
 * Creating a keyring makes no KMS call.
 * The tests that use {@code realKms} call real KMS.
 * For those, every language's server needs AWS credentials that allow GenerateDataKey, Encrypt and Decrypt on KMS_KEY_ARN.
 */
@KeyringFeature("aws-kms")
public class AwsKmsKeyringTest implements KeyringTestDefaults, KeyringContract {

    private static final String PROVIDER_ID = "aws-kms";
    private static final List<String> GRANT_TOKENS = List.of("grant-token-a", "grant-token-b");

    /** An algorithm suite that does not sign, so the materials hold no signing key. */
    private static final AlgorithmSuiteId ALGORITHM_SUITE = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
    private static final int DATA_KEY_LENGTH = 32;

    /**
     * The data key in a scripted KMS reply.
     * It differs from the data key that MockKms fills in, so a test can tell which reply the keyring used.
     */
    private static final byte[] DATA_KEY_FROM_KMS = bytes(DATA_KEY_LENGTH, 1);
    /** The data key in the Decrypt reply that the keyring accepts, after it rejects an earlier reply. */
    private static final byte[] ACCEPTED_DATA_KEY = bytes(DATA_KEY_LENGTH, 2);
    /** The data key that the encryption materials already hold, so OnEncrypt calls Encrypt. */
    private static final byte[] EXISTING_DATA_KEY = bytes(DATA_KEY_LENGTH, 3);
    /** The CiphertextBlob in a scripted GenerateDataKey reply. */
    private static final byte[] GENERATE_DATA_KEY_CIPHERTEXT = bytes(64, 2);
    /** The CiphertextBlob in a scripted Encrypt reply. */
    private static final byte[] ENCRYPT_CIPHERTEXT = bytes(64, 4);

    private static final Map<String, String> ENCRYPTION_CONTEXT = Map.of("purpose", "aws-kms-keyring-test");
    private static final Map<String, String> EMPTY_ENCRYPTION_CONTEXT = Map.of();

    /** An EDK stores its provider info length in 2 bytes, so the provider info holds at most 65535 bytes. */
    private static final int MAX_PROVIDER_INFO_LENGTH = 65535;
    /** A key ARN of exactly {@link #MAX_PROVIDER_INFO_LENGTH} bytes. */
    private static final String LONGEST_KEY_ARN = keyArnOfLength(MAX_PROVIDER_INFO_LENGTH);
    /** A key ARN one byte longer than an EDK's provider info can hold. */
    private static final String TOO_LONG_KEY_ARN = keyArnOfLength(MAX_PROVIDER_INFO_LENGTH + 1);

    /** The most bytes that AWS KMS Encrypt accepts as plaintext. */
    private static final int MAX_KMS_PLAINTEXT_LENGTH = 4096;
    /** A signing key or verification key for materials whose algorithm suite does not sign. */
    private static final byte[] SIGNATURE_KEY = bytes(48, 6);
    /** Provider info that is not UTF-8: 0xFF never appears in UTF-8. */
    private static final byte[] NON_UTF8_PROVIDER_INFO = {(byte) 0xFF, (byte) 0xFE};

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

    @KeyringTest(feature = "aws-kms", name = "the KMS key ID must be provided {0}")
    void kmsKeyIdMustBeProvided(Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# - MUST provide an AWS KMS key identifier

        // AWS KMS key identifier provided: succeeds
        mockKms.allowOneEncryptAndDecrypt(KMS_KEY_ARN);
        mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create()
            .assertEncryptsAndDecrypts();

        // AWS KMS key identifier not provided: fails
        mpl.awsKmsKeyring()
            .kmsClient(mockKms.client())
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    @KeyringTest(feature = "aws-kms", name = "the KMS client must be provided {0}")
    void kmsClientMustBeProvided(Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# - MUST provide an AWS KMS SDK client
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# The AWS KMS SDK client MUST NOT be null.

        // AWS KMS SDK client provided: succeeds
        mockKms.allowOneEncryptAndDecrypt(KMS_KEY_ARN);
        mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create()
            .assertEncryptsAndDecrypts();

        // AWS KMS SDK client not provided: fails
        mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .createFailsWith(INVALID_CONFIGURATION_ERROR)
            .unlessKnownBug("aws-kms-keyring-accepts-missing-kms-client");
    }

    static List<Example<List<String>>> validGrantTokenLists() {
        return KmsFixtures.validGrantTokenLists();
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "grant tokens may be provided {0} {1}",
        inputs = "validGrantTokenLists")
    void grantTokensMayBeProvided(Example<List<String>> grantTokens, Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# - MAY provide a list of Grant Tokens

        // a list of Grant Tokens provided: succeeds
        mockKms.allowOneEncryptAndDecrypt(KMS_KEY_ARN);
        mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .grantTokens(grantTokens.value())
            .create()
            .assertEncryptsAndDecrypts();

        // no Grant Tokens: succeeds
        mockKms.allowOneEncryptAndDecrypt(KMS_KEY_ARN);
        mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create()
            .assertEncryptsAndDecrypts();
    }

    static List<Example<List<String>>> invalidGrantTokenLists() {
        return KmsFixtures.invalidGrantTokenLists();
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "grant tokens must be valid {0} {1}",
        inputs = "invalidGrantTokenLists")
    void grantTokensMustBeValid(Example<List<String>> grantTokens, Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# If the caller provides more than 10 grant tokens, initialization MUST fail.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# If the caller provides a grant token shorter than 1 character or longer than 8192 characters,
        //# initialization MUST fail.

        // 10 or fewer grant tokens, each 1 to 8192 characters: succeeds
        mockKms.allowOneEncryptAndDecrypt(KMS_KEY_ARN);
        mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .grantTokens(GRANT_TOKENS)
            .create()
            .assertEncryptsAndDecrypts();

        // more than 10 grant tokens, or a grant token shorter than 1 character or longer than 8192 characters: fails
        mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .grantTokens(grantTokens.value())
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    @KeyringTest(feature = "aws-kms", name = "the KMS key ID must not be empty {0}")
    void kmsKeyIdMustNotBeEmpty(Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# The AWS KMS key identifier MUST NOT be null or empty.

        // not empty: succeeds
        mockKms.allowOneEncryptAndDecrypt(KMS_KEY_ARN);
        mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create()
            .assertEncryptsAndDecrypts();

        // empty: fails
        mpl.awsKmsKeyring()
            .kmsKeyId("")
            .kmsClient(mockKms.client())
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    static List<Example<String>> invalidKmsIdentifiers() {
        return KmsFixtures.invalidKmsIdentifiers(KMS_KEY_ARN);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the KMS key ID must be a valid identifier, not {0} {1}",
        inputs = "invalidKmsIdentifiers")
    void kmsKeyIdMustBeValidIdentifier(Example<String> malformed, Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# The AWS KMS key identifier MUST be [a valid identifier](aws-kms-key-arn.md#a-valid-aws-kms-identifier).

        // a valid identifier: succeeds
        mockKms.allowOneEncryptAndDecrypt(KMS_KEY_ARN);
        mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create()
            .assertEncryptsAndDecrypts();

        // not a valid identifier: fails
        mpl.awsKmsKeyring()
            .kmsKeyId(malformed.value())
            .kmsClient(mockKms.client())
            .createFailsWith(INVALID_CONFIGURATION_ERROR);
    }

    static List<Example<String>> validKmsIdentifiers() {
        return KmsFixtures.validKmsIdentifiers(KMS_KEY_ARN);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the KMS key ID may be any valid identifier {0} {1}",
        inputs = "validKmsIdentifiers")
    void kmsKeyIdMayBeAnyValidIdentifier(Example<String> kmsKeyId, Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# The AWS KMS key identifier MUST be [a valid identifier](aws-kms-key-arn.md#a-valid-aws-kms-identifier).

        // a valid identifier: succeeds
        // OnDecrypt needs a key ARN, so a keyring for a raw key ID or an alias only runs OnEncrypt.
        // MockKms then replies with KMS_KEY_ARN, because KMS always replies with a key ARN.
        boolean isKeyArn = isKeyArn(kmsKeyId.value());
        mockKms.allowOneEncryptAndDecrypt(isKeyArn ? kmsKeyId.value() : KMS_KEY_ARN);
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(kmsKeyId.value())
            .kmsClient(mockKms.client())
            .create();
        if (isKeyArn) {
            keyring.assertEncryptsAndDecrypts();
        } else {
            keyring.onEncrypt(mpl.newEncryptionMaterials());
        }
    }

    /** Whether {@code kmsIdentifier} has the form {@code arn:<partition>:kms:<Region>:<account>:key/<key ID>}. */
    private static boolean isKeyArn(String kmsIdentifier) {
        String[] parts = kmsIdentifier.split(":", 6);
        return parts.length == 6
            && parts[0].equals("arn")
            && parts[2].equals("kms")
            && parts[5].startsWith("key/");
    }

    // -----------------------------------------------------------------------
    // OnEncrypt, materials without a data key: GenerateDataKey
    // -----------------------------------------------------------------------

    /** MockKms replies with a different key than the keyring's own, and the EDK must record the key from the reply. */
    @KeyringTest(
        feature = "aws-kms",
        name = "OnEncrypt without a data key calls GenerateDataKey {0}")
    void onEncryptWithoutDataKeyCallsGenerateDataKey(Mpl mpl, MockKms mockKms) {
        // materials do not contain a plaintext data key: succeeds

        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextGenerateDataKeyReturns(OTHER_KEY_ARN, DATA_KEY_FROM_KMS, GENERATE_DATA_KEY_CIPHERTEXT);
        EncryptionMaterials encrypted = keyring.onEncrypt(mpl.newEncryptionMaterials());

        assertThat(mockKms.encryptCalls()).noCalls();
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the input [encryption materials](../structures.md#encryption-materials) do not contain a plaintext data key
        //# OnEncrypt MUST attempt to generate a new plaintext data key
        //# by calling [AWS KMS GenerateDataKey](https://docs.aws.amazon.com/kms/latest/APIReference/API_GenerateDataKey.html).
        assertThat(mockKms.generateDataKeyCalls()).onlyOneCall();
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - MUST set the plaintext data key on the [encryption materials](../structures.md#encryption-materials) as the response `Plaintext`.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - MUST output the modified [encryption materials](../structures.md#encryption-materials)
        assertThat(encrypted).hasDataKey(DATA_KEY_FROM_KMS);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - MUST append a new [encrypted data key](../structures.md#encrypted-data-key) to the encrypted data key list in the [encryption materials](../structures.md#encryption-materials), constructed as follows:
        assertThat(encrypted).hasEdkCount(1);
        EncryptedDataKey edk = encrypted.getEncryptedDataKeys().get(0);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - the [ciphertext](../structures.md#ciphertext) MUST be the response `CiphertextBlob`.
        assertThat(edk).hasCiphertext(GENERATE_DATA_KEY_CIPHERTEXT);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - the [key provider id](../structures.md#key-provider-id) MUST be "aws-kms".
        assertThat(edk).hasProviderId(PROVIDER_ID);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - the [key provider information](../structures.md#key-provider-information) MUST be the response `KeyId`.
        assertThat(edk).hasProviderInfo(OTHER_KEY_ARN);
    }

    /** A configured key identifier form with an algorithm suite and its data key length. */
    record RequestCase(Example<String> kmsKeyId, AlgorithmSuiteId suite, int dataKeyLength) {
        @Override
        public String toString() {
            return kmsKeyId.name() + " " + suite.getValue();
        }
    }

    /** Each key identifier form with each AES suite. */
    static List<RequestCase> requestCases() {
        List<RequestCase> cases = new ArrayList<>();
        for (Example<String> kmsKeyId : KmsFixtures.validKmsIdentifiers(KMS_KEY_ARN)) {
            cases.add(new RequestCase(kmsKeyId, ALG_AES_128_GCM_IV12_TAG16_NO_KDF, 16));
            cases.add(new RequestCase(kmsKeyId, ALG_AES_192_GCM_IV12_TAG16_NO_KDF, 24));
            cases.add(new RequestCase(kmsKeyId, ALG_AES_256_GCM_IV12_TAG16_NO_KDF, 32));
        }
        return cases;
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "GenerateDataKey request {0} {1}",
        inputs = "requestCases")
    void generateDataKeyRequest(RequestCase requestCase, Mpl mpl, MockKms mockKms) {
        // GenerateDataKey request: sent
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(requestCase.kmsKeyId().value())
            .kmsClient(mockKms.client())
            .grantTokens(GRANT_TOKENS)
            .create();
        mockKms.nextGenerateDataKeyReturns(KMS_KEY_ARN, dataKeyOfLength(requestCase.dataKeyLength()));
        keyring.onEncrypt(mpl.newEncryptionMaterials(requestCase.suite()));

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the keyring calls AWS KMS GenerateDataKeys, it MUST use the configured AWS KMS client to make the call.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# The keyring MUST call AWS KMS GenerateDataKeys with a request constructed as follows:
        KmsRequestAssert request = assertThat(mockKms.generateDataKeyCalls()).onlyOneCall();
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - `KeyId` MUST be the keyring's KMS key identifier.
        request.sentKeyId(requestCase.kmsKeyId().value());
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - `NumberOfBytes` MUST be the [key derivation input length](../algorithm-suites.md#key-derivation-input-length)
        //# specified by the [algorithm suite](../algorithm-suites.md) included in the input [encryption materials](../structures.md#encryption-materials).
        request.sentNumberOfBytes(requestCase.dataKeyLength());
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - `EncryptionContext` MUST be the [encryption context](../structures.md#encryption-context)
        //# included in the input [encryption materials](../structures.md#encryption-materials).
        request.sentEncryptionContext(ENCRYPTION_CONTEXT);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - `GrantTokens` MUST be this keyring's [grant tokens](https://docs.aws.amazon.com/kms/latest/developerguide/concepts.html#grant_token).
        request.sentGrantTokens(GRANT_TOKENS);
    }

    @KeyringTest(feature = "aws-kms", name = "OnEncrypt fails when GenerateDataKey fails {0}")
    void onEncryptFailsWhenGenerateDataKeyFails(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the call to [AWS KMS GenerateDataKey](https://docs.aws.amazon.com/kms/latest/APIReference/API_GenerateDataKey.html) does not succeed,
        //# OnEncrypt MUST NOT modify the [encryption materials](../structures.md#encryption-materials) and MUST fail.

        // GenerateDataKey call succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // GenerateDataKey call does not succeed: fails
        mockKms.nextGenerateDataKeyFailsWith(KMS_ERROR_CODE);
        keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), KMS_CALL_FAILED_ERROR);
    }

    static List<Example<Integer>> wrongPlaintextLengths() {
        return KmsFixtures.wrongPlaintextLengths(DATA_KEY_LENGTH);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the GenerateDataKey plaintext length must match the suite, not {0} bytes {1}",
        inputs = "wrongPlaintextLengths")
    void generateDataKeyPlaintextLengthMustMatchSuite(Example<Integer> length, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Generate Data Key call succeeds, OnEncrypt MUST verify that the response `Plaintext` length matches
        //# the specification of the [algorithm suite](../algorithm-suites.md)'s Key Derivation Input Length field.

        // Generate Data Key response `Plaintext` length matches: succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // Generate Data Key response `Plaintext` length does not match: fails
        mockKms.nextGenerateDataKeyReturns(KMS_KEY_ARN, dataKeyOfLength(length.value()));
        keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), REJECTED_KMS_REPLY_ERROR);
    }

    /** KeyIds for a KMS reply that are not any form of KMS identifier. */
    static List<Example<String>> garbageReplyKeyIds() {
        return KmsFixtures.garbageReplyKeyIds(KMS_KEY_ARN);
    }

    /** KeyIds for a KMS reply that are KMS identifiers, but not key ARNs. */
    static List<Example<String>> nonArnReplyKeyIds() {
        return KmsFixtures.nonArnReplyKeyIds(KMS_KEY_ARN);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the GenerateDataKey reply KeyId must be a key ARN, not {0} {1}",
        inputs = "garbageReplyKeyIds")
    void generateDataKeyReplyKeyIdMustBeKeyArn(Example<String> keyId, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# The Generate Data Key response’s `KeyId` MUST be [a valid AWS KMS key ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn).

        // Generate Data Key response `KeyId` is a valid AWS KMS key ARN: succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // Generate Data Key response `KeyId` is not a valid AWS KMS key ARN: fails
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(keyId.value());
        keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the GenerateDataKey reply KeyId must be a key ARN, not {0} {1}",
        inputs = "nonArnReplyKeyIds")
    void generateDataKeyReplyKeyIdMustBeKeyArnNotOtherIdentifier(Example<String> keyId, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        EncryptionMaterials materials = mpl.newEncryptionMaterials();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# The Generate Data Key response’s `KeyId` MUST be [a valid AWS KMS key ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn).

        // Generate Data Key response `KeyId` is a valid AWS KMS key ARN: succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // Generate Data Key response `KeyId` is not a valid AWS KMS key ARN: fails
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(keyId.value());
        keyring.onEncryptFailsWith(materials, REJECTED_KMS_REPLY_ERROR)
            .unlessKnownBug("aws-kms-keyring-accepts-reply-key-id-that-is-not-a-key-arn");
    }

    /** The KMS model lets a reply leave out KeyId, so a keyring must check that it is there. */
    @KeyringTest(feature = "aws-kms", name = "the GenerateDataKey reply must have a KeyId {0}")
    void generateDataKeyReplyMustHaveKeyId(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# The Generate Data Key response’s `KeyId` MUST be [a valid AWS KMS key ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn).

        // Generate Data Key response `KeyId` is a valid AWS KMS key ARN: succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // Generate Data Key response has no `KeyId`: fails
        mockKms.nextGenerateDataKeyReturnsNoKeyId();
        keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), REJECTED_KMS_REPLY_ERROR);
    }

    /** The KMS model lets a reply leave out Plaintext, so a keyring must check that it is there. */
    @KeyringTest(feature = "aws-kms", name = "the GenerateDataKey reply must have a Plaintext {0}")
    void generateDataKeyReplyMustHavePlaintext(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Generate Data Key call succeeds, OnEncrypt MUST verify that the response `Plaintext` length matches
        //# the specification of the [algorithm suite](../algorithm-suites.md)'s Key Derivation Input Length field.

        // Generate Data Key response `Plaintext` length matches: succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // Generate Data Key response has no `Plaintext`: fails
        mockKms.nextGenerateDataKeyReturnsNoPlaintextFor(KMS_KEY_ARN);
        keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), REJECTED_KMS_REPLY_ERROR);
    }

    static List<Example<Integer>> invalidCiphertextLengths() {
        return KmsFixtures.invalidCiphertextLengths();
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the GenerateDataKey reply CiphertextBlob must be 1 to 6144 bytes, not {0} bytes {1}",
        inputs = "invalidCiphertextLengths")
    void generateDataKeyReplyCiphertextMustBeValidLength(Example<Integer> length, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Generate Data Key response’s `CiphertextBlob` is not 1 to 6144 bytes long, OnEncrypt MUST fail.

        // Generate Data Key response `CiphertextBlob` is 1 to 6144 bytes long: succeeds
        mockKms.nextGenerateDataKeyReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS, GENERATE_DATA_KEY_CIPHERTEXT);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // Generate Data Key response `CiphertextBlob` is not 1 to 6144 bytes long: fails
        mockKms.nextGenerateDataKeyReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS, bytes(length.value(), 5));
        keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(feature = "aws-kms", name = "the GenerateDataKey reply must have a CiphertextBlob {0}")
    void generateDataKeyReplyMustHaveCiphertext(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Generate Data Key response has no `CiphertextBlob`, OnEncrypt MUST fail.

        // Generate Data Key response has a `CiphertextBlob`: succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // Generate Data Key response has no `CiphertextBlob`: fails
        mockKms.nextGenerateDataKeyReturnsNoCiphertextFor(KMS_KEY_ARN);
        keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(feature = "aws-kms", name = "the GenerateDataKey reply must not have a CiphertextForRecipient {0}")
    void generateDataKeyReplyMustNotHaveCiphertextForRecipient(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Generate Data Key response has a `CiphertextForRecipient`, OnEncrypt MUST fail.

        // Generate Data Key response has no `CiphertextForRecipient`: succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // Generate Data Key response has a `CiphertextForRecipient`: fails
        mockKms.nextGenerateDataKeyReturnsCiphertextForRecipientFor(KMS_KEY_ARN);
        keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(feature = "aws-kms", name = "the GenerateDataKey reply KeyId must fit in an EDK's provider info {0}")
    void generateDataKeyReplyKeyIdMustFitProviderInfo(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Generate Data Key response’s `KeyId` is longer than 65535 bytes as UTF-8, OnEncrypt MUST fail.

        // Generate Data Key response `KeyId` is 65535 bytes: succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(LONGEST_KEY_ARN);
        EncryptionMaterials encrypted = keyring.onEncrypt(mpl.newEncryptionMaterials());
        assertThat(encrypted.getEncryptedDataKeys().get(0)).hasProviderInfo(LONGEST_KEY_ARN);

        // Generate Data Key response `KeyId` is longer than 65535 bytes as UTF-8: fails
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(TOO_LONG_KEY_ARN);
        keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(feature = "aws-kms", name = "OnEncrypt rejects a signing key that the suite does not use {0}")
    void onEncryptRejectsSigningKeyForSuiteThatDoesNotSign(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the input [encryption materials](../structures.md#encryption-materials) contain a [signing key](../structures.md#signing-key)
        //# and their [algorithm suite](../algorithm-suites.md) does not contain an asymmetric signing algorithm,
        //# OnEncrypt MUST fail.

        // algorithm suite does not contain an asymmetric signing algorithm, signing key not present: succeeds
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onEncrypt(mpl.newEncryptionMaterials());

        // algorithm suite does not contain an asymmetric signing algorithm, signing key present: fails
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        EncryptionMaterials withSigningKey = mpl.newEncryptionMaterials().toBuilder()
            .signingKey(ByteBuffer.wrap(SIGNATURE_KEY))
            .build();
        keyring.onEncryptFailsWith(withSigningKey, INVALID_MATERIALS_ERROR);
    }

    // -----------------------------------------------------------------------
    // OnEncrypt, materials with a data key: Encrypt
    // -----------------------------------------------------------------------

    /** MockKms replies with a different key than the keyring's own, and the EDK must record the key from the reply. */
    @KeyringTest(
        feature = "aws-kms",
        name = "OnEncrypt with a data key calls Encrypt {0} {1}",
        inputs = "validKmsIdentifiers")
    void onEncryptWithDataKeyCallsEncrypt(Example<String> kmsKeyId, Mpl mpl, MockKms mockKms) {
        // materials do contain a plaintext data key: succeeds

        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(kmsKeyId.value())
            .kmsClient(mockKms.client())
            .grantTokens(GRANT_TOKENS)
            .create();
        mockKms.nextEncryptReturns(OTHER_KEY_ARN, ENCRYPT_CIPHERTEXT);
        EncryptionMaterials encrypted = keyring.onEncrypt(materialsWithExistingDataKey(mpl));

        assertThat(mockKms.generateDataKeyCalls()).noCalls();
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the input [encryption materials](../structures.md#encryption-materials) do contain a plaintext data key,
        //# OnEncrypt MUST attempt to encrypt the plaintext data key using the configured AWS KMS key identifier.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# The keyring MUST call [AWS KMS Encrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Encrypt.html) using the configured AWS KMS client.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# The keyring MUST AWS KMS Encrypt call with a request constructed as follows:
        KmsRequestAssert request = assertThat(mockKms.encryptCalls()).onlyOneCall();
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - `KeyId` MUST be the configured AWS KMS key identifier.
        request.sentKeyId(kmsKeyId.value());
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - `PlaintextDataKey` MUST be the plaintext data key in the [encryption materials](../structures.md#encryption-materials).
        request.sentPlaintext(EXISTING_DATA_KEY);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - `EncryptionContext` MUST be the [encryption context](../structures.md#encryption-context)
        //# included in the input [encryption materials](../structures.md#encryption-materials).
        request.sentEncryptionContext(ENCRYPTION_CONTEXT);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - `GrantTokens` MUST be this keyring's [grant tokens](https://docs.aws.amazon.com/kms/latest/developerguide/concepts.html#grant_token).
        request.sentGrantTokens(GRANT_TOKENS);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If all Encrypt calls succeed, OnEncrypt MUST output the modified [encryption materials](../structures.md#encryption-materials).
        assertThat(encrypted).hasDataKey(EXISTING_DATA_KEY);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If verified, OnEncrypt MUST append a new [encrypted data key](../structures.md#encrypted-data-key) to the encrypted data key list in the [encryption materials](../structures.md#encryption-materials), constructed as follows:
        assertThat(encrypted).hasEdkCount(1);
        EncryptedDataKey edk = encrypted.getEncryptedDataKeys().get(0);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - The [ciphertext](../structures.md#ciphertext) MUST be the response `CiphertextBlob`.
        assertThat(edk).hasCiphertext(ENCRYPT_CIPHERTEXT);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - The [key provider id](../structures.md#key-provider-id) MUST be "aws-kms".
        assertThat(edk).hasProviderId(PROVIDER_ID);
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - The [key provider information](../structures.md#key-provider-information) MUST be the response `KeyId`.
        assertThat(edk).hasProviderInfo(OTHER_KEY_ARN);
    }

    @KeyringTest(feature = "aws-kms", name = "OnEncrypt fails when Encrypt fails {0}")
    void onEncryptFailsWhenEncryptFails(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the call to [AWS KMS Encrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Encrypt.html) does not succeed, OnEncrypt MUST fail.

        // Encrypt call succeeds
        mockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        keyring.onEncrypt(materialsWithExistingDataKey(mpl));

        // Encrypt call does not succeed: fails
        mockKms.nextEncryptFailsWith(KMS_ERROR_CODE);
        keyring.onEncryptFailsWith(
            materialsWithExistingDataKey(mpl),
            KMS_CALL_FAILED_ERROR);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the Encrypt reply KeyId must be a key ARN, not {0} {1}",
        inputs = "garbageReplyKeyIds")
    void encryptReplyKeyIdMustBeKeyArn(Example<String> keyId, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Encrypt call succeeds the response’s `KeyId` MUST be [A valid AWS KMS key ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn).

        // Encrypt response `KeyId` is a valid AWS KMS key ARN: succeeds
        mockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        keyring.onEncrypt(materialsWithExistingDataKey(mpl));

        // Encrypt response `KeyId` is not a valid AWS KMS key ARN: fails
        mockKms.nextEncryptReturnsCiphertextFor(keyId.value());
        keyring.onEncryptFailsWith(
            materialsWithExistingDataKey(mpl),
            REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the Encrypt reply KeyId must be a key ARN, not {0} {1}",
        inputs = "nonArnReplyKeyIds")
    void encryptReplyKeyIdMustBeKeyArnNotOtherIdentifier(Example<String> keyId, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        EncryptionMaterials materials = materialsWithExistingDataKey(mpl);

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Encrypt call succeeds the response’s `KeyId` MUST be [A valid AWS KMS key ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn).

        // Encrypt response `KeyId` is a valid AWS KMS key ARN: succeeds
        mockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        keyring.onEncrypt(materialsWithExistingDataKey(mpl));

        // Encrypt response `KeyId` is not a valid AWS KMS key ARN: fails
        mockKms.nextEncryptReturnsCiphertextFor(keyId.value());
        keyring.onEncryptFailsWith(materials, REJECTED_KMS_REPLY_ERROR)
            .unlessKnownBug("aws-kms-keyring-accepts-reply-key-id-that-is-not-a-key-arn");
    }

    /** The KMS model lets a reply leave out KeyId, so a keyring must check that it is there. */
    @KeyringTest(feature = "aws-kms", name = "the Encrypt reply must have a KeyId {0}")
    void encryptReplyMustHaveKeyId(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Encrypt call succeeds the response’s `KeyId` MUST be [A valid AWS KMS key ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn).

        // Encrypt response `KeyId` is a valid AWS KMS key ARN: succeeds
        mockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        keyring.onEncrypt(materialsWithExistingDataKey(mpl));

        // Encrypt response has no `KeyId`: fails
        mockKms.nextEncryptReturnsNoKeyId();
        keyring.onEncryptFailsWith(materialsWithExistingDataKey(mpl), REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(feature = "aws-kms", name = "the Encrypt reply must have a CiphertextBlob {0}")
    void encryptReplyMustHaveCiphertext(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Encrypt response has no `CiphertextBlob`, OnEncrypt MUST fail.

        // Encrypt response has a `CiphertextBlob`: succeeds
        mockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        keyring.onEncrypt(materialsWithExistingDataKey(mpl));

        // Encrypt response has no `CiphertextBlob`: fails
        mockKms.nextEncryptReturnsNoCiphertextFor(KMS_KEY_ARN);
        keyring.onEncryptFailsWith(
            materialsWithExistingDataKey(mpl),
            REJECTED_KMS_REPLY_ERROR);
    }

    @KeyringTest(feature = "aws-kms", name = "the Encrypt reply KeyId must fit in an EDK's provider info {0}")
    void encryptReplyKeyIdMustFitProviderInfo(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the Encrypt response’s `KeyId` is longer than 65535 bytes as UTF-8, OnEncrypt MUST fail.

        // Encrypt response `KeyId` is 65535 bytes: succeeds
        mockKms.nextEncryptReturnsCiphertextFor(LONGEST_KEY_ARN);
        EncryptionMaterials encrypted = keyring.onEncrypt(materialsWithExistingDataKey(mpl));
        assertThat(encrypted.getEncryptedDataKeys().get(0)).hasProviderInfo(LONGEST_KEY_ARN);

        // Encrypt response `KeyId` is longer than 65535 bytes as UTF-8: fails
        mockKms.nextEncryptReturnsCiphertextFor(TOO_LONG_KEY_ARN);
        keyring.onEncryptFailsWith(materialsWithExistingDataKey(mpl), REJECTED_KMS_REPLY_ERROR);
    }

    /**
     * A data key one byte short reaches KMS Encrypt, and the keyring rejects it when it adds the EDK.
     * A data key longer than KMS Encrypt accepts is rejected before the call.
     * MockKms has an Encrypt reply for each, so a keyring that skipped the check would succeed.
     */
    @KeyringTest(feature = "aws-kms", name = "OnEncrypt rejects a data key that does not fit the suite {0}")
    void onEncryptRejectsDataKeyThatDoesNotFitSuite(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the input [encryption materials](../structures.md#encryption-materials) contain a plaintext data key
        //# whose length is not the [key derivation input length](../algorithm-suites.md#key-derivation-input-length)
        //# of their [algorithm suite](../algorithm-suites.md), OnEncrypt MUST fail.

        // plaintext data key fits the algorithm suite: succeeds
        mockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        keyring.onEncrypt(materialsWithExistingDataKey(mpl));

        // plaintext data key is one byte short of the algorithm suite: fails
        mockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        keyring.onEncryptFailsWith(
            materialsWithDataKey(mpl.newEncryptionMaterials(), dataKeyOfLength(DATA_KEY_LENGTH - 1)),
            INVALID_MATERIALS_ERROR);

        // plaintext data key is longer than AWS KMS Encrypt accepts: fails
        mockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        keyring.onEncryptFailsWith(
            materialsWithDataKey(mpl.newEncryptionMaterials(), dataKeyOfLength(MAX_KMS_PLAINTEXT_LENGTH + 1)),
            INVALID_MATERIALS_ERROR);
    }

    // -----------------------------------------------------------------------
    // The KMS client that the keyring was given, with real KMS
    //
    // Each test builds two keyrings for KMS_KEY_ARN, which is a us-west-2 key.
    // One keyring gets a us-west-2 KMS client, and the other gets a us-east-2 KMS client.
    // A us-east-2 KMS client cannot use a us-west-2 key.
    // The us-west-2 keyring's call works, which shows that the server's AWS credentials work.
    // The us-east-2 keyring's call fails only if the keyring sends it through the us-east-2 client.
    // A keyring that made its own client from the key ARN's Region would reach us-west-2 and succeed,
    // so the test would catch it.
    // -----------------------------------------------------------------------

    @UsesRealKms
    @KeyringTest(
        feature = "aws-kms",
        name = "GenerateDataKey uses the configured client {0}")
    void generateDataKeyUsesConfiguredClient(Mpl mpl) {
        Keyring usWest2Keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(realKms(REGION))
            .create();
        Keyring usEast2Keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(realKms(OTHER_REGION))
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the keyring calls AWS KMS GenerateDataKeys, it MUST use the configured AWS KMS client to make the call.

        // configured AWS KMS client can use the key: succeeds
        usWest2Keyring.onEncrypt(mpl.newEncryptionMaterials());

        // configured AWS KMS client cannot use the key: fails
        usEast2Keyring.onEncryptFailsWith(mpl.newEncryptionMaterials(), WRONG_REGION_KMS_ERROR);
    }

    @UsesRealKms
    @KeyringTest(feature = "aws-kms", name = "Encrypt uses the configured client {0}")
    void encryptUsesConfiguredClient(Mpl mpl) {
        Keyring usWest2Keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(realKms(REGION))
            .create();
        Keyring usEast2Keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(realKms(OTHER_REGION))
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# The keyring MUST call [AWS KMS Encrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Encrypt.html) using the configured AWS KMS client.

        // configured AWS KMS client can use the key: succeeds
        usWest2Keyring.onEncrypt(
            materialsWithExistingDataKey(mpl));

        // configured AWS KMS client cannot use the key: fails
        usEast2Keyring.onEncryptFailsWith(
            materialsWithExistingDataKey(mpl),
            WRONG_REGION_KMS_ERROR);
    }

    @UsesRealKms
    @KeyringTest(feature = "aws-kms", name = "Decrypt uses the configured client {0}")
    void decryptUsesConfiguredClient(Mpl mpl) {
        Keyring usWest2Keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(realKms(REGION))
            .create();
        Keyring usEast2Keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(realKms(OTHER_REGION))
            .create();
        List<EncryptedDataKey> edks = usWest2Keyring.onEncrypt(mpl.newEncryptionMaterials())
            .getEncryptedDataKeys();

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# To attempt to decrypt a particular [encrypted data key](../structures.md#encrypted-data-key),
        //# OnDecrypt MUST call [AWS KMS Decrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html) with the configured AWS KMS client.

        // configured AWS KMS client can use the key: succeeds
        usWest2Keyring.onDecrypt(mpl.newDecryptionMaterials(), edks);

        // configured AWS KMS client cannot use the key: fails
        usEast2Keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), edks, WRONG_REGION_KMS_ERROR);
    }

    @UsesRealKms
    @KeyringTest(feature = "aws-kms", name = "one language encrypts and another decrypts with real KMS {0}", pairs = true)
    void roundTripWithRealKms(Mpl encryptingMpl, Mpl decryptingMpl) {
        // one language encrypts, another language decrypts: succeeds
        Keyring encryptingKeyring =
            encryptingMpl.awsKmsKeyring()
                .kmsKeyId(KMS_KEY_ARN)
                .kmsClient(realKms(REGION))
                .create();
        EncryptionMaterials encrypted = encryptingKeyring.onEncrypt(encryptingMpl.newEncryptionMaterials());
        assertThat(encrypted).hasEdkCount(1);
        Keyring decryptingKeyring =
            decryptingMpl.awsKmsKeyring()
                .kmsKeyId(KMS_KEY_ARN)
                .kmsClient(realKms(REGION))
                .create();
        DecryptionMaterials decrypted =
            decryptingKeyring.onDecrypt(
                decryptingMpl.newDecryptionMaterials(), encrypted.getEncryptedDataKeys());

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //= reason=real AWS KMS Decrypt returns the data key only for its own CiphertextBlob
        //# - the [ciphertext](../structures.md#ciphertext) MUST be the response `CiphertextBlob`.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - MUST set the plaintext data key on the [decryption materials](../structures.md#decryption-materials) as the response `Plaintext`.
        assertThat(decrypted).hasDataKey(bytes(encrypted.getPlaintextDataKey()));
    }

    // -----------------------------------------------------------------------
    // Checks every keyring must pass
    //
    // KeyringContract holds four tests from keyring-interface.md that every keyring must pass:
    // encryptsAndDecrypts, keepsAnExistingDataKeyOnEncrypt, rejectsDecryptionMaterialsThatHaveADataKey
    // and failsWhenNoEdkMatches.
    // This class implements KeyringContract, so JUnit runs those four tests for the AWS KMS keyring too.
    // The tests don't know how to build an AWS KMS keyring, so this class gives them two things:
    // - workingKeyring: an AWS KMS keyring on MockKms that is ready for any one of the four tests.
    // - edksThatDontMatch: EDKs that this keyring must skip, for failsWhenNoEdkMatches.
    //
    // aws-kms-keyring.md repeats three of the four rules in its own words.
    // This class overrides those three tests only to add the aws-kms-keyring.md annotation.
    // It overrides encryptsAndDecrypts too, to cite the rules that the keyring has OnEncrypt and OnDecrypt.
    // Each override runs the same test as KeyringContract, through KeyringContract.super.
    // -----------------------------------------------------------------------

    /**
     * The MockKms behind the keyring that {@link #workingKeyring} gives the {@link KeyringContract} tests.
     * Those tests only get the keyring, so this class starts the MockKms and closes it after each test.
     */
    private MockKms contractMockKms;

    /**
     * A keyring for KMS_KEY_ARN on MockKms, with the KMS replies that any one {@link KeyringContract} test needs.
     * MockKms answers each call with the next reply set up for that call, such as the next GenerateDataKey reply.
     * <ul>
     *   <li>GenerateDataKey: the first OnEncrypt in every test, which starts with no data key.
     *   <li>Encrypt: the second OnEncrypt in keepsAnExistingDataKeyOnEncrypt, which already has a data key.
     *   <li>Decrypt: the OnDecrypt that shows the keyring can decrypt its own EDKs.
     *   <li>A second Decrypt: for a keyring that wrongly sends KMS an EDK that it should skip.
     *       That call then succeeds, so a test that expects OnDecrypt to fail catches it.
     * </ul>
     * No test uses every reply, and a reply that is never used does no harm.
     */
    @Override
    public Keyring workingKeyring(Mpl mpl) {
        if (contractMockKms == null) {
            contractMockKms = new MockKms();
        }
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(contractMockKms.client())
            .create();
        contractMockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        contractMockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        contractMockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        contractMockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        return keyring;
    }

    /**
     * One EDK for another provider and one for another key.
     * The AWS KMS keyring must skip both without calling KMS, so OnDecrypt fails.
     */
    @Override
    public List<EncryptedDataKey> edksThatDontMatch() {
        return List.of(
            edk(1).toBuilder().keyProviderId("raw-aes").build(),
            withProviderInfo(edk(2), OTHER_KEY_ARN.getBytes(StandardCharsets.UTF_8)));
    }

    @AfterEach
    void stopContractMockKms() {
        if (contractMockKms != null) {
            contractMockKms.close();
        }
    }

    /** The KeyringContract test runs OnEncrypt on new materials, then OnDecrypt on the EDKs it made. */
    @Override
    @KeyringTest
    public void encryptsAndDecrypts(Mpl mpl) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#interface
        //= type=test
        //# MUST implement the [AWS Encryption SDK Keyring interface](../keyring-interface.md#interface)
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# OnEncrypt MUST take [encryption materials](../structures.md#encryption-materials) as input.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# OnDecrypt MUST take [decryption materials](../structures.md#decryption-materials) and
        //# a list of [encrypted data keys](../structures.md#encrypted-data-key) as input.
        KeyringContract.super.encryptsAndDecrypts(mpl);
    }

    /**
     * The KeyringContract test runs OnEncrypt twice.
     * The first OnEncrypt calls GenerateDataKey and puts the data key in the materials.
     * The second OnEncrypt gets those materials, so it must call Encrypt on that data key.
     * The test checks that the data key stays the same and that a second EDK is added.
     */
    @Override
    @KeyringTest
    public void keepsAnExistingDataKeyOnEncrypt(Mpl mpl) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the input [encryption materials](../structures.md#encryption-materials) do contain a plaintext data key,
        //# OnEncrypt MUST attempt to encrypt the plaintext data key using the configured AWS KMS key identifier.
        KeyringContract.super.keepsAnExistingDataKeyOnEncrypt(mpl);
    }

    /**
     * The KeyringContract test makes EDKs with OnEncrypt and shows that OnDecrypt can decrypt them.
     * It then runs OnDecrypt on the same EDKs with materials that already hold a data key, which must fail.
     */
    @Override
    @KeyringTest
    public void rejectsDecryptionMaterialsThatHaveADataKey(Mpl mpl) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# If the [decryption materials](../structures.md#decryption-materials) already contained a valid plaintext data key
        //# OnDecrypt MUST return an error.
        KeyringContract.super.rejectsDecryptionMaterialsThatHaveADataKey(mpl);
    }

    // -----------------------------------------------------------------------
    // OnDecrypt
    // -----------------------------------------------------------------------

    static List<Example<String>> otherProviderIds() {
        return KmsFixtures.otherProviderIds();
    }

    /**
     * An EDK for another provider or key, then an EDK for this keyring's key.
     * Only the second one may reach KMS.
     * MockKms has one reply, so a keyring that sent both would see its second call fail.
     */
    @KeyringTest(
        feature = "aws-kms",
        name = "the provider ID must match aws-kms, not {0} {1}",
        inputs = "otherProviderIds")
    void providerIdMustMatchAwsKms(Example<String> providerId, Mpl mpl, MockKms mockKms) {
        EncryptedDataKey other = edk(1).toBuilder().keyProviderId(providerId.value()).build();

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# The set of encrypted data keys MUST first be filtered to match this keyring’s configuration.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - Its provider ID MUST exactly match the value “aws-kms”.

        // first encrypted data key's provider ID does not match "aws-kms", second's does: succeeds
        assertOnlyMatchingEdkSentToKms(mpl, mockKms, other);
    }

    /**
     * An EDK for another provider, with provider info that is not UTF-8.
     * The keyring must skip it, so OnDecrypt fails only because no EDK matches.
     * MockKms has a Decrypt reply ready, so a keyring that sent the EDK to KMS would decrypt it.
     */
    @KeyringTest(
        feature = "aws-kms",
        name = "the provider ID must match aws-kms, even when the provider info is not UTF-8 {0}")
    void providerIdMustMatchAwsKmsWhenProviderInfoIsNotUtf8(Mpl mpl, MockKms mockKms) {
        EncryptedDataKey other = withProviderInfo(
            edk(1).toBuilder().keyProviderId("raw-aes").build(), NON_UTF8_PROVIDER_INFO);

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - Its provider ID MUST exactly match the value “aws-kms”.

        // first encrypted data key's provider ID does not match "aws-kms", second's does: succeeds
        assertOnlyMatchingEdkSentToKms(mpl, mockKms, other);

        // provider ID does not match "aws-kms": fails
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(other), NO_MATCHING_DATA_KEY_ERROR);
    }

    static List<Example<String>> otherProviderInfos() {
        return KmsFixtures.otherProviderInfos(KMS_KEY_ARN);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the provider info must match the KMS key ID, not {0} {1}",
        inputs = "otherProviderInfos")
    void providerInfoMustMatchKmsKeyId(Example<String> providerInfo, Mpl mpl, MockKms mockKms) {
        EncryptedDataKey other = withProviderInfo(
            edk(1), providerInfo.value().getBytes(StandardCharsets.UTF_8));

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# The set of encrypted data keys MUST first be filtered to match this keyring’s configuration.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - The provider info MUST match the configured AWS KMS key identifier.

        // first encrypted data key's provider info does not match, second's does: succeeds
        assertOnlyMatchingEdkSentToKms(mpl, mockKms, other);
    }

    /** The valid KMS identifiers that are not key ARNs, such as an alias ARN, a raw alias or a raw key ID. */
    static List<Example<String>> kmsIdentifiersThatAreNotKeyArns() {
        return KmsFixtures.validKmsIdentifiers(KMS_KEY_ARN).stream()
            .filter(kmsKeyId -> !isKeyArn(kmsKeyId.value()))
            .toList();
    }

    /**
     * An EDK's provider info is a key ARN, so it can't match a keyring made with an alias or a raw key ID.
     * MockKms has a Decrypt reply for that keyring's identifier,
     * so a keyring that sent the EDK to KMS anyway would decrypt it.
     */
    @KeyringTest(
        feature = "aws-kms",
        name = "the provider info must match the KMS key ID, so no EDK matches {0} {1}",
        inputs = "kmsIdentifiersThatAreNotKeyArns")
    void providerInfoMustMatchKmsKeyIdThatIsNotKeyArn(Example<String> kmsKeyId, Mpl mpl, MockKms mockKms) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - The provider info MUST match the configured AWS KMS key identifier.

        // provider info matches the configured AWS KMS key identifier: succeeds
        Keyring keyArnKeyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyArnKeyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // provider info does not match the configured AWS KMS key identifier: fails
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(kmsKeyId.value())
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturnsDataKeyFor(kmsKeyId.value());
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(edk(1)), KMS_KEY_ID_NOT_KEY_ARN_ERROR);
    }

    static List<Example<byte[]>> nonArnProviderInfos() {
        return KmsFixtures.nonArnProviderInfos(KMS_KEY_ARN);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "the provider info must be a key ARN, not {0} {1}",
        inputs = "nonArnProviderInfos")
    void providerInfoMustBeKeyArn(Example<byte[]> info, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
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

    @KeyringTest(feature = "aws-kms", name = "the provider info must not be an alias ARN {0}")
    void providerInfoMustNotBeAliasArn(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        List<EncryptedDataKey> edks =
            List.of(withProviderInfo(edk(1), ALIAS_ARN.getBytes(StandardCharsets.UTF_8)), edk(2));

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - The provider info MUST be a [valid AWS KMS ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn) with a resource type of `key` or OnDecrypt MUST fail.

        // provider info is a valid AWS KMS ARN with a resource type of `key`: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // provider info resource type is not `key`: fails
        // This reply lets a keyring that skips the alias EDK decrypt EDK 2, so the test catches it.
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), edks, INVALID_PROVIDER_INFO_ERROR)
            .unlessKnownBug("aws-kms-keyring-skips-alias-arn-provider-info");
    }

    /**
     * MockKms has a Decrypt reply ready, so a keyring that sent the bad ciphertext to KMS would decrypt it.
     */
    @KeyringTest(
        feature = "aws-kms",
        name = "an EDK ciphertext must be 1 to 6144 bytes, not {0} bytes {1}",
        inputs = "invalidCiphertextLengths")
    void edkCiphertextMustBeValidLength(Example<Integer> length, Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        EncryptedDataKey badCiphertext = edk(1).toBuilder()
            .ciphertext(ByteBuffer.wrap(bytes(length.value(), 1)))
            .build();

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# If an encrypted data key’s [ciphertext](../structures.md#ciphertext) is not 1 to 6144 bytes long,
        //# the attempt to decrypt it MUST fail without calling AWS KMS Decrypt.

        // first encrypted data key's ciphertext is not 1 to 6144 bytes long, second's is: succeeds
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(badCiphertext, edk(2)));
        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(2));

        // encrypted data key's ciphertext is not 1 to 6144 bytes long: fails
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(badCiphertext), INVALID_CIPHERTEXT_ERROR);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "OnDecrypt attempts each EDK one at a time {0}")
    void onDecryptAttemptsEachEdkOneAtATime(Mpl mpl, MockKms mockKms) {

        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        // first encrypted data key's Decrypt fails, second's succeeds: succeeds
        mockKms.nextDecryptFailsWith(KMS_ERROR_CODE);
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(edk(1), edk(2)));

        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# For each encrypted data key in the filtered set, one at a time, the OnDecrypt MUST attempt to decrypt the data key.
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(1), edk(2));
    }

    @KeyringTest(feature = "aws-kms", name = "OnDecrypt yields all the collected errors {0}")
    void onDecryptYieldsAllCollectedErrors(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        DecryptionMaterials materials = mpl.newDecryptionMaterials();

        // decrypt an encrypted data key: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // fails to successfully decrypt any encrypted data key: fails
        mockKms.nextDecryptFailsWith(KMS_ERROR_CODE);
        mockKms.nextDecryptFailsWith(KMS_ERROR_CODE);
        mockKms.nextDecryptFailsWith(KMS_ERROR_CODE);
        MPLClientError error =
            keyring.onDecryptFailsWith(
                materials, List.of(edk(1), edk(2), edk(3)), KMS_CALL_FAILED_ERROR).error();
        assertEquals(4, mockKms.decryptCalls().size());
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# If this attempt results in an error, then these errors MUST be collected.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# If OnDecrypt fails to successfully decrypt any [encrypted data key](../structures.md#encrypted-data-key),
        //# then it MUST yield an error that includes all the collected errors.
        assertEquals(3, error.getCollectedErrors().size(), "one collected error per EDK tried");
    }

    @KeyringTest(feature = "aws-kms", name = "Decrypt request {0}")
    void decryptRequest(Mpl mpl, MockKms mockKms) {
        // Decrypt request: sent
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .grantTokens(GRANT_TOKENS)
            .create();
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# When calling [AWS KMS Decrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html), the keyring MUST call with a request constructed as follows:
        KmsRequestAssert request = assertThat(mockKms.decryptCalls()).onlyOneCall();
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - `KeyId` MUST be the configured AWS KMS key identifier.
        request.sentKeyId(KMS_KEY_ARN);
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - `CiphertextBlob` MUST be the [encrypted data key ciphertext](../structures.md#ciphertext).
        request.sentCiphertext(bytes(edk(1).getCiphertext()));
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - `EncryptionContext` MUST be the [encryption context](../structures.md#encryption-context) included in the input [decryption materials](../structures.md#decryption-materials).
        request.sentEncryptionContext(ENCRYPTION_CONTEXT);
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - `GrantTokens` MUST be this keyring's [grant tokens](https://docs.aws.amazon.com/kms/latest/developerguide/concepts.html#grant_token).
        request.sentGrantTokens(GRANT_TOKENS);
    }

    @KeyringTest(feature = "aws-kms", name = "KMS requests with an empty encryption context {0}")
    void kmsRequestsWithEmptyEncryptionContext(Mpl mpl, MockKms mockKms) {
        // empty encryption context: sent
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextGenerateDataKeyReturnsDataKeyFor(KMS_KEY_ARN);
        EncryptionMaterials generated = keyring.onEncrypt(mpl.newEncryptionMaterials(EMPTY_ENCRYPTION_CONTEXT));
        mockKms.nextEncryptReturnsCiphertextFor(KMS_KEY_ARN);
        keyring.onEncrypt(generated);
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(EMPTY_ENCRYPTION_CONTEXT), generated.getEncryptedDataKeys());

        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# - `EncryptionContext` MUST be the [encryption context](../structures.md#encryption-context)
        //# included in the input [encryption materials](../structures.md#encryption-materials).
        assertThat(mockKms.generateDataKeyCalls())
            .onlyOneCall()
            .sentEncryptionContext(EMPTY_ENCRYPTION_CONTEXT);
        assertThat(mockKms.encryptCalls())
            .onlyOneCall()
            .sentEncryptionContext(EMPTY_ENCRYPTION_CONTEXT);
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - `EncryptionContext` MUST be the [encryption context](../structures.md#encryption-context) included in the input [decryption materials](../structures.md#decryption-materials).
        assertThat(mockKms.decryptCalls())
            .onlyOneCall()
            .sentEncryptionContext(EMPTY_ENCRYPTION_CONTEXT);
    }

    @KeyringTest(feature = "aws-kms", name = "the Decrypt reply KeyId must equal the KMS key ID {0}")
    void decryptReplyKeyIdMustEqualKmsKeyId(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - The `KeyId` field in the response MUST equal the configured AWS KMS key identifier.
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# If the response does not satisfies these requirements then an error MUST be collected
        //# and the next encrypted data key in the filtered set MUST be attempted.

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
    @KeyringTest(feature = "aws-kms", name = "the Decrypt reply must have a KeyId {0}")
    void decryptReplyMustHaveKeyId(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - The `KeyId` field in the response MUST equal the configured AWS KMS key identifier.

        // Decrypt response `KeyId` equals: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // Decrypt response has no `KeyId`: fails
        mockKms.nextDecryptReturnsNoKeyId();
        keyring.onDecryptFailsWith(mpl.newDecryptionMaterials(), List.of(edk(1)), REJECTED_KMS_REPLY_ERROR);
    }

    /** The KMS model lets a reply leave out Plaintext, so a keyring must check that it is there. */
    @KeyringTest(feature = "aws-kms", name = "the Decrypt reply must have a Plaintext {0}")
    void decryptReplyMustHavePlaintext(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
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

    @KeyringTest(
        feature = "aws-kms",
        name = "the Decrypt reply plaintext length must match the suite {0}")
    void decryptReplyPlaintextLengthMustMatchSuite(Mpl mpl, MockKms mockKms) {
        byte[] halfLengthPlaintext = dataKeyOfLength(DATA_KEY_LENGTH / 2);
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - The length of the response’s `Plaintext` MUST equal the [key derivation input length](../algorithm-suites.md#key-derivation-input-length)
        //# specified by the [algorithm suite](../algorithm-suites.md) included in the input [decryption materials](../structures.md#decryption-materials).
        //
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# If the response does not satisfies these requirements then an error MUST be collected
        //# and the next encrypted data key in the filtered set MUST be attempted.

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

    @KeyringTest(feature = "aws-kms", name = "OnDecrypt rejects a verification key that the suite does not use {0}")
    void onDecryptRejectsVerificationKeyForSuiteThatDoesNotSign(Mpl mpl, MockKms mockKms) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# If the input [decryption materials](../structures.md#decryption-materials) contain a [verification key](../structures.md#verification-key)
        //# and their [algorithm suite](../algorithm-suites.md) does not contain an asymmetric signing algorithm,
        //# OnDecrypt MUST fail.

        // algorithm suite does not contain an asymmetric signing algorithm, verification key not present: succeeds
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        keyring.onDecrypt(mpl.newDecryptionMaterials(), List.of(edk(1)));

        // algorithm suite does not contain an asymmetric signing algorithm, verification key present: fails
        mockKms.nextDecryptReturnsDataKeyFor(KMS_KEY_ARN);
        DecryptionMaterials withVerificationKey = mpl.newDecryptionMaterials().toBuilder()
            .verificationKey(ByteBuffer.wrap(SIGNATURE_KEY))
            .build();
        keyring.onDecryptFailsWith(withVerificationKey, List.of(edk(1)), INVALID_MATERIALS_ERROR);
    }

    @KeyringTest(
        feature = "aws-kms",
        name = "OnDecrypt returns immediately after the first data key decrypts {0}")
    void onDecryptReturnsImmediately(Mpl mpl, MockKms mockKms) {

        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();

        // first encrypted data key decrypts: succeeds
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(edk(1), edk(2)));

        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - MUST set the plaintext data key on the [decryption materials](../structures.md#decryption-materials) as the response `Plaintext`.
        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - MUST immediately return the modified [decryption materials](../structures.md#decryption-materials).
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(1));
    }

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------

    /**
     * An aws-kms EDK for this keyring's key.
     * Each {@code seed} gives a different ciphertext, so the tests can tell EDKs apart.
     */
    private static EncryptedDataKey edk(int seed) {
        return Materials.edk(PROVIDER_ID, KMS_KEY_ARN, seed);
    }

    /** {@code other}, then an EDK for this keyring's key: OnDecrypt succeeds and sends only the second one to KMS. */
    private static void assertOnlyMatchingEdkSentToKms(Mpl mpl, MockKms mockKms, EncryptedDataKey other) {
        Keyring keyring = mpl.awsKmsKeyring()
            .kmsKeyId(KMS_KEY_ARN)
            .kmsClient(mockKms.client())
            .create();
        mockKms.nextDecryptReturns(KMS_KEY_ARN, DATA_KEY_FROM_KMS);
        DecryptionMaterials decrypted = keyring.onDecrypt(
            mpl.newDecryptionMaterials(), List.of(other, edk(2)));
        assertThat(decrypted).hasDataKey(DATA_KEY_FROM_KMS);
        assertThat(mockKms.decryptCalls()).sentInOrder(edk(2));
    }

    /** New encryption materials that already hold {@link #EXISTING_DATA_KEY}. */
    private static EncryptionMaterials materialsWithExistingDataKey(Mpl mpl) {
        return materialsWithDataKey(mpl.newEncryptionMaterials(), EXISTING_DATA_KEY);
    }

    /** A KMS client that calls real KMS in {@code region}. */
    private static KmsClientConfig realKms(String region) {
        return KmsClientConfig.builder().region(region).build();
    }

    /** A key ARN for KMS_KEY_ARN's account and Region, with a key ID that makes it {@code length} bytes. */
    private static String keyArnOfLength(int length) {
        String prefix = KMS_KEY_ARN.substring(0, KMS_KEY_ARN.indexOf("key/") + "key/".length());
        return prefix + "a".repeat(length - prefix.length());
    }
}
