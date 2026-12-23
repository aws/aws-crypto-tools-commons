package aws.cryptography.esdk.testserver.tests;

import aws.cryptography.testserver.tests.Example;
import aws.cryptography.testserver.tests.ExampleCases;
import aws.cryptography.testserver.tests.FeatureGate;
import aws.cryptography.testserver.tests.KnownBugGate;
import aws.cryptography.testserver.tests.LanguageServerRegistry;
import aws.cryptography.testserver.tests.LanguageServerTarget;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

import aws.cryptography.esdk.testserver.client.model.AesWrappingAlg;
import aws.cryptography.esdk.testserver.client.model.AwsKmsDiscoveryKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsMrkKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsMrkMultiKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsMultiKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.CryptographicMaterialsManager;
import aws.cryptography.esdk.testserver.client.model.DefaultCmmConfig;
import aws.cryptography.esdk.testserver.client.model.DiscoveryFilter;
import aws.cryptography.esdk.testserver.client.model.ESDKClientConfig;
import aws.cryptography.esdk.testserver.client.model.ESDKClientError;
import aws.cryptography.esdk.testserver.client.model.ESDKCommitmentPolicy;
import aws.cryptography.esdk.testserver.client.model.GenericServerError;
import aws.cryptography.esdk.testserver.client.model.Keyring;
import aws.cryptography.esdk.testserver.client.model.MultiKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.RawAesKeyringConfig;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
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
    private static final String OTHER_REGION = "us-east-1";
    private static final String OTHER_ACCOUNT = "111122223333";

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

    @ParameterizedTest(name = "the AWS KMS multi-keyring key IDs must not be empty {0}")
    @MethodSource("targets")
    void multiKeyringKmsKeyIdsMustNotBeEmpty(LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-multi-keyrings.md#aws-kms-multi-keyring
        //= type=test
        //# If any of the AWS KMS key identifiers is not a [valid AWS KMS key ARN](aws-kms-key-arn.md#a-valid-aws-kms-arn), this function MUST fail.

        FeatureGate.require(Set.of("aws-kms-multi"), languageServer);

        // valid AWS KMS key ARN: succeeds
        assertCreates(languageServer, awsKmsMulti(KEY_ARN, List.of(MRK_ARN)));

        // not a valid AWS KMS key ARN: fails
        assertCreateFails(languageServer, awsKmsMulti(KEY_ARN, List.of("")));
    }

    static Stream<Arguments> accountIdsThatMatchNothing() {
        return ExampleCases.withEachLanguageServer(List.of(
            new Example<>("no account IDs", List.<String>of()),
            new Example<>("an empty account ID", List.of(""))));
    }

    @ParameterizedTest(name = "the discovery filter account IDs must not be empty, not {0} {1}")
    @MethodSource("accountIdsThatMatchNothing")
    void discoveryFilterAccountIdsMustNotBeEmpty(Example<List<String>> accountIds,
                                                 LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#initialization
        //= type=test
        //# If the discovery filter has an empty set of accounts, initialization MUST fail.
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#initialization
        //= type=test
        //# If the discovery filter's set of accounts contains an empty string, initialization MUST fail.

        FeatureGate.require(Set.of("aws-kms-discovery"), languageServer);

        // set of accounts not empty: succeeds
        assertCreates(languageServer, discovery("aws", List.of(ACCOUNT)));

        // empty set of accounts, or set of accounts contains an empty string: fails
        assertCreateFails(languageServer, discovery("aws", accountIds.value()));
    }

    /** A generator and a child that are the same multi-Region key. */
    static Stream<Arguments> relatedMrks() {
        return ExampleCases.withEachLanguageServer(List.of(
            new Example<>("MRK ARN in another Region", withRegion(MRK_ARN, OTHER_REGION)),
            new Example<>("raw MRK ID", keyId(MRK_ARN))));
    }

    @ParameterizedTest(name = "the MRK multi-keyring key IDs must not be related multi-Region keys, not {0} {1}")
    @MethodSource("relatedMrks")
    void mrkMultiKeyringKeyIdsMustNotBeRelatedMrks(Example<String> child, LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-mrk-are-unique.md#implementation
        //= type=test
        //# If any duplicate multi-region resource ids exist,
        //# this function MUST yield an error
        //# that includes all identifiers with duplicate resource ids
        //# not only the first duplicate found.

        FeatureGate.require(Set.of("aws-kms-mrk-multi"), languageServer);

        // zero duplicate resource ids: succeeds
        assertCreates(languageServer, awsKmsMrkMulti(MRK_ARN, List.of(KMS.mrk2Arn())));

        // duplicate multi-region resource ids exist: fails
        assertCreateFails(languageServer, awsKmsMrkMulti(MRK_ARN, List.of(child.value())));
    }

    /** Key IDs that are not two multi-Region keys with the same key ID. */
    static Stream<Arguments> keyIdsThatAreNotRelatedMrks() {
        String keyId = keyId(KEY_ARN);
        return ExampleCases.withEachLanguageServer(List.of(
            new Example<>("an MRK and a raw alias", List.of(MRK_ARN, "alias/x")),
            new Example<>("a key ARN in two Regions", List.of(KEY_ARN, withRegion(KEY_ARN, OTHER_REGION))),
            new Example<>("a raw key ID twice", List.of(keyId, keyId))));
    }

    @ParameterizedTest(name = "the MRK multi-keyring may have key IDs that are not related multi-Region keys {0} {1}")
    @MethodSource("keyIdsThatAreNotRelatedMrks")
    void mrkMultiKeyringMayHaveKeyIdsThatAreNotRelatedMrks(Example<List<String>> keyIds,
                                                           LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-mrk-are-unique.md#implementation
        //= type=test
        //# If the list does not contain any [multi-Region keys](aws-kms-key-arn.md#identifying-an-aws-kms-multi-region-key)
        //# this function MUST exit successfully.
        //= spec/framework/aws-kms/aws-kms-mrk-are-unique.md#implementation
        //= type=test
        //# If there are zero duplicate resource ids between the multi-region keys,
        //# this function MUST exit successfully

        FeatureGate.require(Set.of("aws-kms-mrk-multi"), languageServer);

        // no multi-Region keys, or zero duplicate resource ids: succeeds
        assertCreates(languageServer, awsKmsMrkMulti(keyIds.value().get(0), keyIds.value().subList(1, 2)));
    }

    // -----------------------------------------------------------------------
    // OnEncrypt
    // -----------------------------------------------------------------------

    /** AWS KMS keyrings for KEY_ARN that get a data key from the multi-keyring's generator. */
    static Stream<Arguments> kmsChildKeyrings() {
        return ExampleCases.withEachLanguageServer(List.of(
            new Example<>("AWS KMS keyring", awsKms(KEY_ARN)),
            new Example<>("AWS KMS multi-keyring with no generator", awsKmsMulti(null, List.of(KEY_ARN)))));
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

    static Stream<Arguments> filtersThatDoNotMatch() {
        return ExampleCases.withEachLanguageServer(List.of(
            new Example<>("another account", discovery("aws", List.of(OTHER_ACCOUNT))),
            new Example<>("another partition", discovery("aws-cn", List.of(ACCOUNT)))));
    }

    @ParameterizedTest(name = "a discovery keyring only decrypts keys that match its discovery filter, not {0} {1}")
    @MethodSource("filtersThatDoNotMatch")
    void discoveryOnlyDecryptsKeysThatMatchFilter(Example<Keyring> otherFilter, LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - If a discovery filter is configured, its partition and the provider info partition MUST match.
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# - If a discovery filter is configured, its set of accounts MUST contain the provider info account.

        FeatureGate.require(Set.of("aws-kms", "aws-kms-discovery"), languageServer);
        byte[] ciphertext = EsdkOps.encrypt(languageServer.endpoint(), config(awsKms(KEY_ARN)), PLAINTEXT);

        // partition matches, and set of accounts contains the provider info account: succeeds
        assertDecrypts(languageServer, discovery("aws", List.of(ACCOUNT)), ciphertext);

        // partition does not match, or set of accounts does not contain the provider info account: fails
        assertDecryptFails(languageServer, otherFilter.value(), ciphertext);
    }

    /**
     * The message's first encrypted data key is a raw AES one, whose provider info is not an AWS KMS ARN or UTF-8.
     * A discovery filter is configured, so the keyring reads the provider info of each AWS KMS encrypted data key.
     */
    @ParameterizedTest(name = "a discovery keyring skips an encrypted data key of another provider {0}")
    @MethodSource("targets")
    void discoverySkipsOtherProvidersDataKey(LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-discovery-keyring.md#ondecrypt
        //= type=test
        //# If an encrypted data key's provider ID does not match “aws-kms”,
        //# OnDecrypt MUST NOT fail because of that encrypted data key's provider info.

        Keyring encrypting = multi(rawAes(), List.of(awsKms(KEY_ARN)));
        Set<String> features = new HashSet<>(EsdkClientConfigs.featuresOf(config(encrypting)));
        features.add("aws-kms-discovery");
        FeatureGate.require(features, languageServer);
        byte[] ciphertext = EsdkOps.encrypt(languageServer.endpoint(), config(encrypting), PLAINTEXT);

        // first encrypted data key's provider ID does not match “aws-kms”, second's matches the discovery filter: succeeds
        KnownBugGate.gateDeclared("aws-kms-discovery-keyring-fails-on-other-provider-info", languageServer,
            () -> assertDecrypts(languageServer, discovery("aws", List.of(ACCOUNT)), ciphertext));

        // first encrypted data key's provider ID does not match “aws-kms”, second's does not match the discovery filter: fails
        assertDecryptFails(languageServer, discovery("aws", List.of(OTHER_ACCOUNT)), ciphertext);
    }

    @ParameterizedTest(name = "an MRK-aware keyring decrypts with a single-Region key that is identical {0}")
    @MethodSource("targets")
    void mrkKeyringDecryptsIdenticalSingleRegionKey(LanguageServerTarget languageServer) {
        //= spec/framework/aws-kms/aws-kms-mrk-keyring.md#ondecrypt
        //= type=test
        //# - The the function [AWS KMS MRK Match for Decrypt](aws-kms-mrk-match-for-decrypt.md#implementation)
        //# called with the configured AWS KMS key identifier and the provider info MUST return `true`.
        //= spec/framework/aws-kms/aws-kms-mrk-match-for-decrypt.md#implementation
        //= type=test
        //# If both identifiers are identical, this function MUST return `true`.

        FeatureGate.require(Set.of("aws-kms-mrk"), languageServer);
        byte[] ciphertext = EsdkOps.encrypt(languageServer.endpoint(), config(awsKmsMrk(KEY_ARN)), PLAINTEXT);

        // both identifiers are identical: succeeds
        assertDecrypts(languageServer, awsKmsMrk(KEY_ARN), ciphertext);

        // not identical, and not a multi-Region key: fails
        assertDecryptFails(languageServer, awsKmsMrk(withRegion(KEY_ARN, OTHER_REGION)), ciphertext);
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

    private static String withRegion(String keyArn, String region) {
        String[] parts = keyArn.split(":", 6);
        parts[3] = region;
        return String.join(":", parts);
    }

    private static Keyring awsKms(String kmsKeyId) {
        return Keyring.builder()
            .awsKms(AwsKmsKeyringConfig.builder().kmsKeyId(kmsKeyId).build())
            .build();
    }

    private static Keyring awsKmsMrk(String kmsKeyId) {
        return Keyring.builder()
            .awsKmsMrk(AwsKmsMrkKeyringConfig.builder().kmsKeyId(kmsKeyId).build())
            .build();
    }

    private static Keyring awsKmsMulti(String generator, List<String> kmsKeyIds) {
        return Keyring.builder()
            .awsKmsMultiKeyring(AwsKmsMultiKeyringConfig.builder()
                .generator(generator)
                .kmsKeyIds(kmsKeyIds)
                .build())
            .build();
    }

    private static Keyring awsKmsMrkMulti(String generator, List<String> kmsKeyIds) {
        return Keyring.builder()
            .awsKmsMrkMultiKeyring(AwsKmsMrkMultiKeyringConfig.builder()
                .generator(generator)
                .kmsKeyIds(kmsKeyIds)
                .build())
            .build();
    }

    private static Keyring discovery(String partition, List<String> accountIds) {
        return Keyring.builder()
            .awsKmsDiscovery(AwsKmsDiscoveryKeyringConfig.builder()
                .discoveryFilter(DiscoveryFilter.builder()
                    .partition(partition)
                    .accountIds(accountIds)
                    .build())
                .build())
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
