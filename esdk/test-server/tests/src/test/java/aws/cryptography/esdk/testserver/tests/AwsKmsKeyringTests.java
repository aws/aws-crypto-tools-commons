package aws.cryptography.esdk.testserver.tests;

import aws.cryptography.testserver.tests.Example;
import aws.cryptography.testserver.tests.ExampleCases;
import aws.cryptography.testserver.tests.FeatureGate;
import aws.cryptography.testserver.tests.LanguageServerRegistry;
import aws.cryptography.testserver.tests.LanguageServerTarget;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

import aws.cryptography.esdk.testserver.client.model.AesWrappingAlg;
import aws.cryptography.esdk.testserver.client.model.AwsKmsKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.CryptographicMaterialsManager;
import aws.cryptography.esdk.testserver.client.model.DefaultCmmConfig;
import aws.cryptography.esdk.testserver.client.model.ESDKClientConfig;
import aws.cryptography.esdk.testserver.client.model.ESDKClientError;
import aws.cryptography.esdk.testserver.client.model.ESDKCommitmentPolicy;
import aws.cryptography.esdk.testserver.client.model.GenericServerError;
import aws.cryptography.esdk.testserver.client.model.Keyring;
import aws.cryptography.esdk.testserver.client.model.MultiKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.RawAesKeyringConfig;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * AWS KMS keyring rules, checked through the ESDK test server.
 * The JavaScript AWS KMS keyring has no MPL test server, so these tests are the ones that reach it.
 * Each test runs once per language, on the KMS keys in {@link KmsRuntimeConfig}.
 * Tests that only call CreateClient make no AWS KMS call.
 */
class AwsKmsKeyringTests {

    private static final KmsRuntimeConfig KMS = KmsRuntimeConfig.fromRuntime();
    private static final String KEY_ARN = KMS.symmetricKeyArn();
    private static final String MRK_ARN = KMS.mrkArn();
    private static final String ACCOUNT = KEY_ARN.split(":")[4];

    private static final byte[] PLAINTEXT =
        "esdk-test-server aws-kms-keyring plaintext".getBytes(StandardCharsets.UTF_8);

    static List<LanguageServerTarget> targets() {
        return LanguageServerRegistry.shared().targets();
    }

    // -----------------------------------------------------------------------
    // Initialization
    // -----------------------------------------------------------------------

    /** KMS key ARNs with one part wrong. */
    static Stream<Arguments> malformedKeyArns() {
        String keyId = keyId(KEY_ARN);
        String region = KEY_ARN.split(":")[3];
        return ExampleCases.withEachLanguageServer(List.of(
            new Example<>("starts with foo", "foo:aws:kms:" + region + ":" + ACCOUNT + ":key/" + keyId),
            new Example<>("empty partition", "arn::kms:" + region + ":" + ACCOUNT + ":key/" + keyId),
            new Example<>("service s3", "arn:aws:s3:" + region + ":" + ACCOUNT + ":key/" + keyId),
            new Example<>("empty Region", "arn:aws:kms::" + ACCOUNT + ":key/" + keyId),
            new Example<>("empty account", "arn:aws:kms:" + region + "::key/" + keyId),
            new Example<>("resource foo/<key ID>", "arn:aws:kms:" + region + ":" + ACCOUNT + ":foo/" + keyId)));
    }

    @ParameterizedTest(name = "the KMS key ID must be a valid identifier, not {0} {1}")
    @MethodSource("malformedKeyArns")
    void kmsKeyIdMustBeValidIdentifier(Example<String> malformed, LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# The AWS KMS key identifier MUST be [a valid identifier](aws-kms-key-arn.md#a-valid-aws-kms-identifier).

        FeatureGate.require(Set.of("aws-kms"), languageServer);

        // a valid identifier: succeeds
        assertCreates(languageServer, awsKms(KEY_ARN));

        // not a valid identifier: fails
        assertCreateFails(languageServer, awsKms(malformed.value()));
    }

    static Stream<Arguments> rawKmsIdentifiers() {
        return ExampleCases.withEachLanguageServer(List.of(
            new Example<>("raw key ID", keyId(KEY_ARN)),
            new Example<>("raw alias", "alias/x")));
    }

    @ParameterizedTest(name = "the KMS key ID may be any valid identifier {0} {1}")
    @MethodSource("rawKmsIdentifiers")
    void kmsKeyIdMayBeAnyValidIdentifier(Example<String> kmsKeyId, LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
        //= type=test
        //# The AWS KMS key identifier MUST be [a valid identifier](aws-kms-key-arn.md#a-valid-aws-kms-identifier).

        FeatureGate.require(Set.of("aws-kms"), languageServer);

        // a valid identifier: succeeds
        assertCreates(languageServer, awsKms(kmsKeyId.value()));
    }

    // -----------------------------------------------------------------------
    // OnEncrypt
    // -----------------------------------------------------------------------

    /** The AWS KMS keyring for KEY_ARN, which gets a data key from the multi-keyring's generator. */
    static Stream<Arguments> kmsChildKeyrings() {
        return ExampleCases.withEachLanguageServer(List.of(
            new Example<>("AWS KMS keyring", awsKms(KEY_ARN))));
    }

    @ParameterizedTest(name = "OnEncrypt with a data key encrypts it with the KMS key {0} {1}")
    @MethodSource("kmsChildKeyrings")
    void onEncryptWithDataKeyEncryptsIt(Example<Keyring> child, LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#onencrypt
        //= type=test
        //# If the input [encryption materials](../structures.md#encryption-materials) do contain a plaintext data key,
        //# OnEncrypt MUST attempt to encrypt the plaintext data key using the configured AWS KMS key identifier.

        Keyring withChild = multi(rawAes(), List.of(child.value()));
        FeatureGate.require(EsdkClientConfigs.featuresOf(config(withChild)), languageServer);
        Keyring withoutChild = multi(rawAes(), List.of());

        // encryption materials contain a plaintext data key: succeeds
        byte[] ciphertext = EsdkOps.encrypt(languageServer.endpoint(), config(withChild), PLAINTEXT);
        assertDecrypts(languageServer, awsKms(KEY_ARN), ciphertext);

        // no AWS KMS keyring encrypts the plaintext data key: fails
        byte[] rawAesOnly = EsdkOps.encrypt(languageServer.endpoint(), config(withoutChild), PLAINTEXT);
        assertDecryptFails(languageServer, awsKms(KEY_ARN), rawAesOnly);
    }

    // -----------------------------------------------------------------------
    // OnDecrypt
    // -----------------------------------------------------------------------

    @ParameterizedTest(name = "OnDecrypt only decrypts encrypted data keys of the configured KMS key {0}")
    @MethodSource("targets")
    void onDecryptOnlyDecryptsConfiguredKey(LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt
        //= type=test
        //# - The provider info MUST match the configured AWS KMS key identifier.

        FeatureGate.require(Set.of("aws-kms"), languageServer);
        byte[] ciphertext = EsdkOps.encrypt(languageServer.endpoint(), config(awsKms(KEY_ARN)), PLAINTEXT);

        // provider info matches the configured AWS KMS key identifier: succeeds
        assertDecrypts(languageServer, awsKms(KEY_ARN), ciphertext);

        // provider info does not match the configured AWS KMS key identifier: fails
        assertDecryptFails(languageServer, awsKms(MRK_ARN), ciphertext);
    }

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------

    private static void assertCreates(LanguageServerTarget languageServer, Keyring keyring) {
        assertDoesNotThrow(() -> EsdkOps.createClient(languageServer.endpoint(), config(keyring)),
            "CreateClient must accept " + keyring + " (" + languageServer + ")");
    }

    private static void assertCreateFails(LanguageServerTarget languageServer, Keyring keyring) {
        assertThrows(GenericServerError.class,
            () -> EsdkOps.createClient(languageServer.endpoint(), config(keyring)),
            "CreateClient must reject " + keyring + " (" + languageServer + ")");
    }

    private static void assertDecrypts(LanguageServerTarget languageServer, Keyring keyring, byte[] ciphertext) {
        assertArrayEquals(PLAINTEXT,
            assertDoesNotThrow(() -> EsdkOps.decrypt(languageServer.endpoint(), config(keyring), ciphertext)),
            "decrypt with " + keyring + " must return the plaintext (" + languageServer + ")");
    }

    private static void assertDecryptFails(LanguageServerTarget languageServer, Keyring keyring, byte[] ciphertext) {
        assertThrows(ESDKClientError.class,
            () -> EsdkOps.decrypt(languageServer.endpoint(), config(keyring), ciphertext),
            "decrypt with " + keyring + " must fail (" + languageServer + ")");
    }

    private static ESDKClientConfig config(Keyring keyring) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(CryptographicMaterialsManager.builder()
                .defaultMember(DefaultCmmConfig.builder().keyring(keyring).build())
                .build())
            .build();
    }

    /** The key ID at the end of a key ARN, such as {@code mrk-<hex>} for a multi-Region key. */
    private static String keyId(String keyArn) {
        return keyArn.substring(keyArn.indexOf(":key/") + ":key/".length());
    }

    private static Keyring awsKms(String kmsKeyId) {
        return Keyring.builder()
            .awsKms(AwsKmsKeyringConfig.builder().kmsKeyId(kmsKeyId).build())
            .build();
    }

    private static Keyring multi(Keyring generator, List<Keyring> children) {
        return Keyring.builder()
            .multi(MultiKeyringConfig.builder()
                .generator(generator)
                .childKeyrings(children)
                .build())
            .build();
    }

    private static Keyring rawAes() {
        return Keyring.builder()
            .rawAes(RawAesKeyringConfig.builder()
                .keyNamespace("esdk-test-server")
                .keyName("aws-kms-keyring-test-key")
                .wrappingKey(ByteBuffer.wrap(new byte[32]))
                .wrappingAlg(AesWrappingAlg.ALG_AES256_GCM_IV12_TAG16)
                .build())
            .build();
    }

}
