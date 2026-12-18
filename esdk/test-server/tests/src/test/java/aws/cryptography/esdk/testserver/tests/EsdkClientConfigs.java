package aws.cryptography.esdk.testserver.tests;

import aws.cryptography.esdk.testserver.client.model.AesWrappingAlg;
import aws.cryptography.esdk.testserver.client.model.AwsKmsDiscoveryKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsHierarchicalKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsMrkKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsMrkMultiKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsMultiKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.AwsKmsRsaKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.CachingCmmConfig;
import aws.cryptography.esdk.testserver.client.model.CryptographicMaterialsManager;
import aws.cryptography.esdk.testserver.client.model.DefaultCmmConfig;
import aws.cryptography.esdk.testserver.client.model.EcdhCurveSpec;
import aws.cryptography.esdk.testserver.client.model.EphemeralPrivateKeyToStaticPublicKeyConfig;
import aws.cryptography.esdk.testserver.client.model.ESDKAlgorithmSuiteId;
import aws.cryptography.esdk.testserver.client.model.ESDKClientConfig;
import aws.cryptography.esdk.testserver.client.model.ESDKCommitmentPolicy;
import aws.cryptography.esdk.testserver.client.model.Keyring;
import aws.cryptography.esdk.testserver.client.model.KmsRsaEncryptionAlgorithm;
import aws.cryptography.esdk.testserver.client.model.MultiKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.PaddingScheme;
import aws.cryptography.esdk.testserver.client.model.PublicKeyDiscoveryConfig;
import aws.cryptography.esdk.testserver.client.model.RawAesKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.RawEcdhKeyAgreementScheme;
import aws.cryptography.esdk.testserver.client.model.RawEcdhKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.RawPrivateKeyToStaticPublicKeyConfig;
import aws.cryptography.esdk.testserver.client.model.RawRsaKeyringConfig;
import aws.cryptography.esdk.testserver.client.model.RequiredEncryptionContextCmmConfig;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashSet;
import java.util.Collections;
import java.util.List;
import java.util.Set;

/**
 * Fully-offline ESDK client configurations for the blob round-trip Tests. Every
 * configuration here runs with NO AWS/KMS/network: only Raw-AES and Raw-RSA
 * keyrings, multi-keyrings combining those, and the Default and
 * Required-Encryption-Context CMMs — the keyring/CMM/algorithm-suite combinations
 * the Java ESDK supports offline (design "Java Hardening Pass (Offline)",
 * Requirements 2.1, 2.2, 2.5, 4.2, 4.3, 4.4).
 *
 * <p>The original single {@link #rawAes()} config (Raw-AES / Default CMM,
 * {@code REQUIRE_ENCRYPT_REQUIRE_DECRYPT}) is preserved for the example Tests and
 * the stream round-trip; task 14.3 adds {@link #scenarios()} — a set of
 * round-trip-<em>compatible</em> {@link Scenario}s (same key material on encrypt
 * and decrypt) that broadens the generators feeding Property 1 while keeping the
 * property statement unchanged ({@code decrypt(encrypt(x)) == x}, byte-for-byte).
 *
 * <p>These builders use the generated <em>client</em> model shapes, keeping the
 * Tests dependent only on the one generated Test_Client.
 *
 * <p><strong>AWS KMS keyrings</strong> are contributed to {@link #scenarios()} as
 * online, <strong>required</strong> scenarios (task 15.5): they are always
 * contributed and always run against the {@code KMS_Test_Resources}, whose ARNs
 * default in {@link KmsRuntimeConfig} so no environment variables are needed to
 * target the shared keys. A run does not pass unless these scenarios run and
 * pass, so AWS credentials (developer credentials locally, GitHub OIDC in CI)
 * must be present — there is no offline skip. Only {@link #offlineScenarios()} is
 * credential-free; it feeds the arbitrary-plaintext property tests, which stay
 * offline. The <strong>Caching CMM</strong> scenarios wrap a Default CMM over a Raw
 * AES, Raw RSA, or AWS KMS keyring and require the {@code caching} Feature and that
 * keyring's Feature.
 */
public final class EsdkClientConfigs {

    /**
     * A fixed 32-byte wrapping key (all bytes distinct-enough for a valid AES-256
     * key; the exact value is irrelevant as long as encrypt and decrypt share it).
     */
    private static final byte[] WRAPPING_KEY_32 = new byte[] {
        0, 1, 2, 3, 4, 5, 6, 7,
        8, 9, 10, 11, 12, 13, 14, 15,
        16, 17, 18, 19, 20, 21, 22, 23,
        24, 25, 26, 27, 28, 29, 30, 31
    };

    /** A second, distinct 32-byte wrapping key for multi-keyring coverage. */
    private static final byte[] WRAPPING_KEY_32_B = new byte[] {
        31, 30, 29, 28, 27, 26, 25, 24,
        23, 22, 21, 20, 19, 18, 17, 16,
        15, 14, 13, 12, 11, 10, 9, 8,
        7, 6, 5, 4, 3, 2, 1, 0
    };

    private static final String KEY_NAMESPACE = "esdk-test-server";
    private static final String KEY_NAME = "raw-aes-round-trip-key";
    private static final String KEY_NAME_B = "raw-aes-round-trip-key-b";
    private static final String RSA_KEY_NAME = "raw-rsa-round-trip-key";

    /**
     * A single RSA key pair, generated once and PEM-encoded, carrying BOTH the
     * public key (for encrypt) and the private key (for decrypt) so a Raw-RSA
     * keyring built from it round-trips on its own (raw-rsa-keyring.md).
     */
    private static final PemKeyPair RSA_KEY_PAIR = generateRsaPemKeyPair();

    /**
     * A second, independent RSA key pair published under the SAME namespace/name as
     * {@link #RSA_KEY_PAIR}: a decryptor holding it matches the EDK's provider fields but
     * fails the actual unwrap.
     */
    private static final PemKeyPair RSA_KEY_PAIR_MISMATCHED = generateRsaPemKeyPair();

    /** The sender's and recipient's static P-256 key pairs for the Raw-ECDH scenarios. */
    private static final EcKeyPair ECDH_SENDER = generateEcKeyPair("secp256r1");
    private static final EcKeyPair ECDH_RECIPIENT = generateEcKeyPair("secp256r1");

    private EsdkClientConfigs() {
    }

    /**
     * @return a fresh {@link ESDKClientConfig} for an offline Raw-AES / Default-CMM
     *     client with {@code REQUIRE_ENCRYPT_REQUIRE_DECRYPT} commitment. Preserved
     *     for the example Tests and the stream round-trip.
     */
    public static ESDKClientConfig rawAes() {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(defaultCmm(rawAesKeyring()))
            .build();
    }

    /**
     * @return a Raw-AES / Default-CMM config whose wrapping key is <em>different</em>
     *     from {@link #rawAes()}'s, so it cannot decrypt ciphertext produced by
     *     {@link #rawAes()} — used by the modeled-error transmission Tests to force
     *     an ESDK decrypt failure (an {@code ESDKClientError}).
     */
    public static ESDKClientConfig rawAesIncompatibleKey() {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(defaultCmm(rawAesKeyringB()))
            .build();
    }

    /**
     * @return a Raw-AES / Default-CMM config carrying the given commitment
     *     {@code policy}. Used by {@code KeyCommitmentTests} to exercise all three
     *     commitment policies against the full algorithm-suite set; the suite is
     *     selected per-{@code Encrypt} via {@code EncryptInput.algorithmSuiteId}.
     *     Fully offline (Raw-AES); the same keyring works for every suite,
     *     including signing suites.
     */
    public static ESDKClientConfig rawAesWithCommitmentPolicy(ESDKCommitmentPolicy policy) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(policy)
            .cmm(defaultCmm(rawAesKeyring()))
            .build();
    }

    /**
     * @return a Raw-AES multi-keyring (generator + one child, so two EDKs) Default-CMM config
     *     under {@code REQUIRE_ENCRYPT_REQUIRE_DECRYPT}, with no encrypted-data-key cap. The
     *     two raw-AES keyrings both round-trip, and either alone can decrypt.
     */
    public static ESDKClientConfig rawAesMulti() {
        return rawAesMulti(2);
    }

    /**
     * @return a Raw-AES multi-keyring config like {@link #rawAesMulti()} that writes
     *     {@code edkCount} EDKs: the generator's, then one for each of {@code edkCount - 1}
     *     copies of the child keyring.
     */
    public static ESDKClientConfig rawAesMulti(int edkCount) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(defaultCmm(rawAesMultiKeyring(edkCount)))
            .build();
    }

    /**
     * @return the {@code edkCount}-EDK multi-keyring config of {@link #rawAesMulti(int)} with the
     *     encrypted-data-key count capped at {@code maxEncryptedDataKeys}.
     */
    public static ESDKClientConfig rawAesMultiWithMaxEdks(int edkCount, long maxEncryptedDataKeys) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .maxEncryptedDataKeys(maxEncryptedDataKeys)
            .cmm(defaultCmm(rawAesMultiKeyring(edkCount)))
            .build();
    }

    private static Keyring rawAesMultiKeyring(int edkCount) {
        return multiKeyring(rawAesKeyring(), Collections.nCopies(edkCount - 1, rawAesKeyringB()));
    }

    /**
     * @return a Raw-AES / Default-CMM config over the multi-keyring's generator keyring alone,
     *     with the encrypted-data-key count capped at {@code maxEncryptedDataKeys}. Decrypts a
     *     {@link #rawAesMulti()} message without multi-keyring support, so the cap is
     *     exercisable on targets that support only single raw-AES keyrings.
     */
    public static ESDKClientConfig rawAesWithMaxEdks(long maxEncryptedDataKeys) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .maxEncryptedDataKeys(maxEncryptedDataKeys)
            .cmm(defaultCmm(rawAesKeyring()))
            .build();
    }

    /**
     * @return a Default-CMM config over a multi-keyring of Raw-RSA generator + Raw-AES child,
     *     so an encrypted message carries an RSA EDK first and an AES EDK second.
     */
    public static ESDKClientConfig rawRsaPlusAesMulti() {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(defaultCmm(multiKeyring(rawRsaKeyring(), List.of(rawAesKeyring()))))
            .build();
    }

    /**
     * @return the decrypt-side counterpart to {@link #rawRsaPlusAesMulti()} whose Raw-RSA
     *     keyring carries a DIFFERENT private key under the same namespace/name: the RSA EDK's
     *     provider fields match, so the unwrap is attempted and fails hard, and decrypt must
     *     continue to the Raw-AES child (multi-keyring.md#ondecrypt).
     */
    public static ESDKClientConfig rawRsaMismatchedKeyPlusAesMulti() {
        Keyring mismatchedRsa = Keyring.builder()
            .rawRsa(RawRsaKeyringConfig.builder()
                .keyNamespace(KEY_NAMESPACE)
                .keyName(RSA_KEY_NAME)
                .paddingScheme(PaddingScheme.OAEP_SHA256_MGF1)
                .publicKey(ByteBuffer.wrap(RSA_KEY_PAIR_MISMATCHED.publicPem()))
                .privateKey(ByteBuffer.wrap(RSA_KEY_PAIR_MISMATCHED.privatePem()))
                .build())
            .build();
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(defaultCmm(multiKeyring(mismatchedRsa, List.of(rawAesKeyring()))))
            .build();
    }

    /**
     * @return a Raw-AES / Default-CMM config whose keyring uses the given key namespace and
     *     key name (sharing the standard wrapping key), for wire assertions over the EDK
     *     provider fields.
     */
    public static ESDKClientConfig rawAesNamed(String keyNamespace, String keyName) {
        Keyring keyring = Keyring.builder()
            .rawAes(RawAesKeyringConfig.builder()
                .keyNamespace(keyNamespace)
                .keyName(keyName)
                .wrappingKey(ByteBuffer.wrap(WRAPPING_KEY_32.clone()))
                .wrappingAlg(AesWrappingAlg.ALG_AES256_GCM_IV12_TAG16)
                .build())
            .build();
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(defaultCmm(keyring))
            .build();
    }

    /**
     * @return a Raw-RSA / Default-CMM config whose keyring uses the given key namespace and key
     *     name with the standard key pair, for wire assertions over the EDK provider fields.
     */
    public static ESDKClientConfig rawRsaNamed(String keyNamespace, String keyName) {
        Keyring keyring = Keyring.builder()
            .rawRsa(RawRsaKeyringConfig.builder()
                .keyNamespace(keyNamespace)
                .keyName(keyName)
                .paddingScheme(PaddingScheme.OAEP_SHA256_MGF1)
                .publicKey(ByteBuffer.wrap(RSA_KEY_PAIR.publicPem()))
                .privateKey(ByteBuffer.wrap(RSA_KEY_PAIR.privatePem()))
                .build())
            .build();
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(defaultCmm(keyring))
            .build();
    }

    /**
     * @return a Raw-AES config whose CMM is a Required-Encryption-Context CMM over a Default CMM,
     *     requiring {@code requiredKeys} (dropped from the header on encrypt, demanded again on
     *     decrypt). Fully offline.
     */
    public static ESDKClientConfig rawAesRequiredEc(List<String> requiredKeys) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(requiredEcCmm(defaultCmm(rawAesKeyring()), requiredKeys))
            .build();
    }

    /**
     * @return a Default-CMM config over ONLY the second Raw-AES keyring (key "b"). Used to prove a
     *     decrypt keyring holding just one of several EDKs' wrapping keys can still decrypt.
     */
    public static ESDKClientConfig rawAesBOnly() {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(defaultCmm(rawAesKeyringB()))
            .build();
    }

    /**
     * @return a Default-CMM config over a Raw-RSA keyring built with the PUBLIC key only (no private
     *     key), so it can wrap on encrypt but cannot unwrap on decrypt. Non-committing so a
     *     public-only asymmetric keyring is valid.
     */
    public static ESDKClientConfig rawRsaPublicOnly() {
        Keyring publicOnly = Keyring.builder()
            .rawRsa(RawRsaKeyringConfig.builder()
                .keyNamespace(KEY_NAMESPACE)
                .keyName(RSA_KEY_NAME)
                .paddingScheme(PaddingScheme.OAEP_SHA256_MGF1)
                .publicKey(ByteBuffer.wrap(RSA_KEY_PAIR.publicPem()))
                .build())
            .build();
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.FORBID_ENCRYPT_ALLOW_DECRYPT)
            .cmm(defaultCmm(publicOnly))
            .build();
    }

    /**
     * @return a Hierarchical-keyring / Default-CMM config carrying the given commitment
     *     {@code policy} — the online counterpart to {@link #rawAesWithCommitmentPolicy}.
     *     Commitment behavior is keyring-independent, so this is deliberately redundant with the
     *     Raw-AES variant; it exists so a server that builds only the hierarchical keyring still
     *     gets commitment-policy coverage. Online: reaches KMS + the DynamoDB branch-key store.
     */
    public static ESDKClientConfig hierarchicalWithCommitmentPolicy(ESDKCommitmentPolicy policy) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(policy)
            .cmm(defaultCmm(hierarchicalKeyring(HierarchicalRuntimeConfig.fromRuntime())))
            .build();
    }

    /**
     * @return a Default-CMM config over a multi-keyring with children but NO generator. It can
     *     decrypt (a child may match) but cannot create a data key on encrypt.
     */
    public static ESDKClientConfig rawAesChildrenOnlyMulti() {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(defaultCmm(Keyring.builder()
                .multi(MultiKeyringConfig.builder()
                    .childKeyrings(List.of(rawAesKeyring()))
                    .build())
                .build()))
            .build();
    }

    // -----------------------------------------------------------------------
    // Task 14.3: broadened, round-trip-compatible scenarios for Property 1.
    // -----------------------------------------------------------------------

    /**
     * A single round-trip scenario. {@code config} builds the <em>encrypt</em>
     * client; {@code decryptConfig} builds the <em>decrypt</em> client. For most
     * scenarios {@code decryptConfig} is {@code null} and {@code config} is used
     * for BOTH legs, so the material is guaranteed compatible. A distinct
     * {@code decryptConfig} is only needed when the encrypt and decrypt legs must
     * use different keyrings for the same round trip — notably the
     * {@code AwsKmsDiscovery} scenario, where encrypt uses an encrypting KMS
     * keyring and decrypt uses a decrypt-only discovery keyring over the same
     * account/region (design "KMS Keyring Coverage (Online)").
     *
     * @param label human-readable scenario name (diagnostics only).
     * @param config the ESDK client configuration for the encrypt leg (and, when
     *     {@code decryptConfig} is {@code null}, the decrypt leg too).
     * @param algorithmSuiteId optional algorithm-suite override for encrypt, or
     *     {@code null} to use the client default.
     * @param requiredEncryptionContextKeys keys the CMM requires to be present in
     *     the encryption context on encrypt and supplied again on decrypt.
     * @param decryptConfig optional distinct config for the decrypt leg, or
     *     {@code null} to reuse {@code config} on both legs.
     */
    public record Scenario(
        String label,
        ESDKClientConfig config,
        ESDKAlgorithmSuiteId algorithmSuiteId,
        List<String> requiredEncryptionContextKeys,
        ESDKClientConfig decryptConfig,
        Set<String> features) {

        /** Defensive copy of the required Features (Feature_Catalog names). */
        public Scenario {
            features = Set.copyOf(features);
        }

        /**
         * Convenience constructor for the common case where one config builds both
         * the encrypt and decrypt client (no distinct decrypt config). Requires the
         * Features of the keyrings and CMMs in {@code config}.
         */
        public Scenario(
            String label,
            ESDKClientConfig config,
            ESDKAlgorithmSuiteId algorithmSuiteId,
            List<String> requiredEncryptionContextKeys) {
            this(label, config, algorithmSuiteId, requiredEncryptionContextKeys, null,
                featuresOf(config));
        }

        /**
         * Convenience constructor for a scenario with a distinct decrypt config
         * (e.g. {@code AwsKmsDiscovery}); requires the Features of both configs.
         */
        public Scenario(
            String label,
            ESDKClientConfig config,
            ESDKAlgorithmSuiteId algorithmSuiteId,
            List<String> requiredEncryptionContextKeys,
            ESDKClientConfig decryptConfig) {
            this(label, config, algorithmSuiteId, requiredEncryptionContextKeys, decryptConfig,
                union(featuresOf(config), featuresOf(decryptConfig)));
        }

        /**
         * @return the config to build the decrypt client with: the distinct
         *     {@link #decryptConfig()} when present, otherwise {@link #config()}.
         */
        public ESDKClientConfig decryptConfigOrDefault() {
            return decryptConfig != null ? decryptConfig : config;
        }

        @Override
        public String toString() {
            return label;
        }
    }

    /**
     * @return the representative set of offline, round-trip-compatible scenarios
     *     the broadened Property 1 iterates over: Raw-AES and Raw-RSA keyrings,
     *     multi-keyrings combining raw keyrings, the Default and
     *     Required-Encryption-Context CMMs, and committing / non-committing /
     *     no-KDF algorithm-suite selection. Every scenario keeps encrypt and
     *     decrypt material compatible so {@code decrypt(encrypt(x)) == x} holds.
     */
    public static List<Scenario> scenarios() {
        List<Scenario> scenarios = new ArrayList<>(offlineScenarios());
        // Online KMS scenarios (Requirements 14.1, 14.2). These are REQUIRED: they
        // are always contributed and always run against the KMS_Test_Resources —
        // whose ARNs default in KmsRuntimeConfig, so no environment variables are
        // needed to target the shared keys — and a run does not pass unless they
        // run and pass. AWS credentials (developer creds locally, OIDC in CI) must
        // therefore be present; there is no offline skip.
        KmsRuntimeConfig kms = KmsRuntimeConfig.fromRuntime();
        // Ensure this JVM's ambient AWS region matches the configured KMS region
        // (design: KMS runtime configuration).
        kms.configureAwsRegion();
        scenarios.addAll(kmsScenarios(kms));
        // AWS KMS Hierarchical keyring (online, required): a DynamoDB branch-key
        // store wrapped by a KMS key, built via the Dafny/legacy MPL key store
        // path. Tagged with the hierarchical Feature so the matrix runs it only
        // over pairs whose endpoints declare hierarchical supported (the Rust
        // server); Java and Python declare it unsupported and skip it.
        HierarchicalRuntimeConfig hierarchical = HierarchicalRuntimeConfig.fromRuntime();
        hierarchical.configureAwsRegion();
        scenarios.add(hierarchicalScenario(hierarchical));
        return List.copyOf(scenarios);
    }

    /**
     * @return the fully-offline, round-trip-compatible scenarios (no AWS access):
     *     Raw-AES, Raw-RSA, and Raw-ECDH keyrings, multi-keyrings combining raw keyrings, the
     *     Default and Required-Encryption-Context CMMs, and committing /
     *     non-committing / no-KDF algorithm-suite selection. Always contributed.
     */
    public static List<Scenario> offlineScenarios() {
        return List.of(
            // Raw-AES + Default CMM (the baseline), client-default suite.
            new Scenario("rawAes+default",
                require(defaultCmm(rawAesKeyring())), null, List.of()),

            // Raw-RSA + Default CMM, client-default suite (keyring has pub+priv).
            new Scenario("rawRsa+default",
                require(defaultCmm(rawRsaKeyring())), null, List.of()),

            // Multi-keyring combining two Raw-AES keyrings (generator + one child).
            new Scenario("multi(rawAes,rawAes)+default",
                require(defaultCmm(multiKeyring(rawAesKeyring(),
                    List.of(rawAesKeyringB())))), null, List.of()),

            // Multi-keyring combining a Raw-AES generator with a Raw-RSA child.
            new Scenario("multi(rawAes,rawRsa)+default",
                require(defaultCmm(multiKeyring(rawAesKeyring(),
                    List.of(rawRsaKeyring())))), null, List.of()),

            // Required-Encryption-Context CMM over a Default CMM / Raw-AES keyring.
            new Scenario("rawAes+requiredEncryptionContext",
                require(requiredEcCmm(defaultCmm(rawAesKeyring()),
                    List.of("purpose", "tenant"))),
                null, List.of("purpose", "tenant")),

            // Algorithm-suite selection: committing + signed suite (needs a
            // commit-key-capable commitment policy).
            new Scenario("rawAes+committingSigned",
                require(defaultCmm(rawAesKeyring())),
                ESDKAlgorithmSuiteId.ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY_ECDSA_P384,
                List.of()),

            // Algorithm-suite selection: non-committing HKDF suite (commitment must
            // be forbidden on encrypt and allowed on decrypt).
            new Scenario("rawAes+nonCommittingHkdf",
                forbid(defaultCmm(rawAesKeyring())),
                ESDKAlgorithmSuiteId.ALG_AES_256_GCM_IV12_TAG16_HKDF_SHA256,
                List.of()),

            // Algorithm-suite selection: non-committing, no-KDF suite.
            new Scenario("rawAes+nonCommittingNoKdf",
                forbid(defaultCmm(rawAesKeyring())),
                ESDKAlgorithmSuiteId.ALG_AES_128_GCM_IV12_TAG16_NO_KDF,
                List.of()),

            // Raw-ECDH static sender key to the recipient's public key, the same
            // keyring on both legs.
            new Scenario("rawEcdh(static)+default",
                require(defaultCmm(rawEcdhStaticKeyring())), null, List.of(), null,
                Set.of("raw-ecdh")),

            // Raw-ECDH static on encrypt; the recipient decrypts by discovery.
            new Scenario("rawEcdh(static->discovery)+default",
                require(defaultCmm(rawEcdhStaticKeyring())), null, List.of(),
                require(defaultCmm(rawEcdhDiscoveryKeyring())),
                Set.of("raw-ecdh")),

            // Raw-ECDH ephemeral sender key on encrypt; the recipient decrypts by
            // discovery.
            new Scenario("rawEcdh(ephemeral->discovery)+default",
                require(defaultCmm(rawEcdhEphemeralKeyring())), null, List.of(),
                require(defaultCmm(rawEcdhDiscoveryKeyring())),
                Set.of("raw-ecdh")),

            // Caching CMM over a Default CMM / Raw-AES keyring on both legs.
            new Scenario("rawAes+caching",
                require(cachingCmm(defaultCmm(rawAesKeyring()), null)), null, List.of(), null,
                Set.of("raw-aes", "caching")),

            // Caching CMM over a Default CMM / Raw-RSA keyring on both legs.
            new Scenario("rawRsa+caching",
                require(cachingCmm(defaultCmm(rawRsaKeyring()), null)), null, List.of(), null,
                Set.of("raw-rsa", "caching")));
    }

    /** Time-to-live of the Caching CMM's cached materials, in seconds. */
    private static final int CACHE_TTL_SECONDS = 60;

    /**
     * A Caching CMM over {@code underlying} with a {@value #CACHE_TTL_SECONDS}s
     * time-to-live, limited to {@code limitMessages} messages per data key when
     * non-null.
     */
    static CryptographicMaterialsManager cachingCmm(CryptographicMaterialsManager underlying,
                                                     Long limitMessages) {
        CachingCmmConfig.Builder caching = CachingCmmConfig.builder()
            .underlyingCMM(underlying)
            .cacheLimitTtlSeconds(CACHE_TTL_SECONDS);
        if (limitMessages != null) {
            caching.limitMessages(limitMessages);
        }
        return CryptographicMaterialsManager.builder().caching(caching.build()).build();
    }

    /**
     * @return a {@code REQUIRE_ENCRYPT_REQUIRE_DECRYPT} client whose Caching CMM
     *     wraps a Default CMM / Raw-AES keyring, limited to {@code limitMessages}
     *     messages per data key when non-null.
     */
    public static ESDKClientConfig rawAesCaching(Long limitMessages) {
        return require(cachingCmm(defaultCmm(rawAesKeyring()), limitMessages));
    }

    /**
     * @return a client with {@code policy} whose Caching CMM wraps a Default CMM /
     *     Raw-AES keyring and uses the server's materials cache named
     *     {@code sharedCacheName}, under the cache partition {@code partitionId}.
     *     Clients built from the same name and partition share cache entries.
     */
    public static ESDKClientConfig rawAesSharedCaching(ESDKCommitmentPolicy policy,
                                                       String sharedCacheName, String partitionId) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(policy)
            .cmm(CryptographicMaterialsManager.builder()
                .caching(CachingCmmConfig.builder()
                    .underlyingCMM(defaultCmm(rawAesKeyring()))
                    .cacheLimitTtlSeconds(CACHE_TTL_SECONDS)
                    .sharedCacheName(sharedCacheName)
                    .partitionId(partitionId)
                    .build())
                .build())
            .build();
    }

    /**
     * @return a {@code REQUIRE_ENCRYPT_REQUIRE_DECRYPT} client whose Caching CMM wraps a
     *     Default CMM / Raw-AES keyring, uses the server's materials cache named
     *     {@code sharedCacheName} under the partition {@code partitionId}, and lets one data
     *     key encrypt {@code limitMessages} messages and {@code limitBytes} bytes for
     *     {@code ttlSeconds} seconds.
     */
    public static ESDKClientConfig rawAesSharedCaching(String sharedCacheName, String partitionId,
                                                       int ttlSeconds, long limitMessages, long limitBytes) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(CryptographicMaterialsManager.builder()
                .caching(CachingCmmConfig.builder()
                    .underlyingCMM(defaultCmm(rawAesKeyring()))
                    .cacheLimitTtlSeconds(ttlSeconds)
                    .sharedCacheName(sharedCacheName)
                    .partitionId(partitionId)
                    .limitMessages(limitMessages)
                    .limitBytes(limitBytes)
                    .build())
                .build())
            .build();
    }

    private static Keyring rawEcdhKeyring(RawEcdhKeyAgreementScheme scheme) {
        return Keyring.builder()
            .rawEcdh(RawEcdhKeyringConfig.builder()
                .keyAgreementScheme(scheme)
                .curveSpec(EcdhCurveSpec.ECC_NIST_P256)
                .build())
            .build();
    }

    private static Keyring rawEcdhStaticKeyring() {
        return rawEcdhKeyring(RawEcdhKeyAgreementScheme.builder()
            .rawPrivateKeyToStaticPublicKey(RawPrivateKeyToStaticPublicKeyConfig.builder()
                .senderStaticPrivateKey(ByteBuffer.wrap(ECDH_SENDER.privatePem()))
                .recipientPublicKey(ByteBuffer.wrap(ECDH_RECIPIENT.publicDer()))
                .build())
            .build());
    }

    private static Keyring rawEcdhEphemeralKeyring() {
        return rawEcdhKeyring(RawEcdhKeyAgreementScheme.builder()
            .ephemeralPrivateKeyToStaticPublicKey(EphemeralPrivateKeyToStaticPublicKeyConfig.builder()
                .recipientPublicKey(ByteBuffer.wrap(ECDH_RECIPIENT.publicDer()))
                .build())
            .build());
    }

    private static Keyring rawEcdhDiscoveryKeyring() {
        return rawEcdhKeyring(RawEcdhKeyAgreementScheme.builder()
            .publicKeyDiscovery(PublicKeyDiscoveryConfig.builder()
                .recipientStaticPrivateKey(ByteBuffer.wrap(ECDH_RECIPIENT.privatePem()))
                .build())
            .build());
    }

    // -----------------------------------------------------------------------
    // Task 15.5: online, credential-gated KMS scenarios.
    // -----------------------------------------------------------------------

    /**
     * Build the online KMS round-trip scenarios from a complete {@link
     * KmsRuntimeConfig} (Requirements 14.1, 14.2). Each is round-trip-compatible:
     * the same key material decrypts what it encrypted, EXCEPT the discovery
     * scenario, which encrypts with the symmetric KMS keyring and decrypts with a
     * KMS discovery keyring over the same account/region (via the Scenario's
     * distinct {@code decryptConfig}). All use the client-default committing suite
     * under {@code REQUIRE_ENCRYPT_REQUIRE_DECRYPT}; the RSA keyring supplies its
     * KMS key id + RSAES-OAEP-SHA-256 padding (the server fetches the public key
     * from KMS at construction when the config omits it).
     *
     * @param kms the resolved, complete KMS runtime configuration.
     * @return the KMS scenarios contributed to {@link #scenarios()} when gated on.
     */
    private static List<Scenario> kmsScenarios(KmsRuntimeConfig kms) {
        return List.of(
            // AwsKms: single symmetric KMS key on both legs.
            new Scenario("awsKms",
                require(defaultCmm(awsKmsKeyring(kms.symmetricKeyArn()))), null, List.of()),

            // AwsKmsMrk: single multi-region KMS key on both legs.
            new Scenario("awsKmsMrk",
                require(defaultCmm(awsKmsMrkKeyring(kms.mrkArn()))), null, List.of()),

            // AwsKmsMultiKeyring: symmetric key as generator (+ MRK as a child key).
            new Scenario("awsKmsMultiKeyring",
                require(defaultCmm(awsKmsMultiKeyring(
                    kms.symmetricKeyArn(), List.of(kms.mrkArn())))), null, List.of()),

            // AwsKmsMrkMultiKeyring: the first MRK as generator + the SECOND MRK
            // as a child, so the MRK-aware multi-keyring spans two genuinely
            // distinct multi-region keys (both KMS_Test_Resources MRKs).
            new Scenario("awsKmsMrkMultiKeyring",
                require(defaultCmm(awsKmsMrkMultiKeyring(
                    kms.mrkArn(), List.of(kms.mrk2Arn())))), null, List.of()),

            // AwsKmsRsa: asymmetric RSA KMS key with RSAES-OAEP-SHA-256 padding.
            // The AwsKmsRsaKeyring rejects algorithm suites with asymmetric
            // (ECDSA) signing, so pin a committing, NON-signing suite rather than
            // the client-default committing+ECDSA suite (still commitment-capable,
            // so REQUIRE_ENCRYPT_REQUIRE_DECRYPT is satisfied).
            new Scenario("awsKmsRsa",
                require(defaultCmm(awsKmsRsaKeyring(
                    kms.rsaKeyArn(), KmsRsaEncryptionAlgorithm.RSAES_OAEP_SHA_256))),
                ESDKAlgorithmSuiteId.ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY,
                List.of()),

            // AwsKmsDiscovery: encrypt with the symmetric KMS keyring, decrypt with
            // a KMS discovery keyring over the same region (distinct decryptConfig).
            new Scenario("awsKmsDiscovery",
                require(defaultCmm(awsKmsKeyring(kms.symmetricKeyArn()))),
                null,
                List.of(),
                require(defaultCmm(awsKmsDiscoveryKeyring()))),

            // Caching CMM over a Default CMM / symmetric KMS keyring on both legs.
            new Scenario("awsKms+caching",
                require(cachingCmm(defaultCmm(awsKmsKeyring(kms.symmetricKeyArn())), null)),
                null, List.of(), null, Set.of("aws-kms", "caching")));
    }

    /**
     * The Feature_Catalog Features a client config needs: one per keyring and
     * non-default CMM it contains, recursing into multi-keyring members and
     * wrapping CMMs. A server that supports exactly those Features runs the
     * scenario.
     */
    static Set<String> featuresOf(ESDKClientConfig config) {
        Set<String> features = new LinkedHashSet<>();
        if (config != null) {
            addCmmFeatures(config.getCmm(), features);
        }
        return Set.copyOf(features);
    }

    private static void addCmmFeatures(CryptographicMaterialsManager cmm, Set<String> out) {
        if (cmm == null) {
            return;
        }
        if (cmm.getDefault() != null) {
            addKeyringFeatures(cmm.getDefault().getKeyring(), out);
        } else if (cmm.getRequiredEncryptionContext() != null) {
            out.add("required-encryption-context");
            addCmmFeatures(cmm.getRequiredEncryptionContext().getUnderlyingCMM(), out);
        } else if (cmm.getCaching() != null) {
            out.add("caching");
            addCmmFeatures(cmm.getCaching().getUnderlyingCMM(), out);
        }
    }

    private static void addKeyringFeatures(Keyring keyring, Set<String> out) {
        if (keyring == null) {
            return;
        }
        if (keyring.getRawAes() != null) {
            out.add("raw-aes");
        } else if (keyring.getRawRsa() != null) {
            out.add("raw-rsa");
        } else if (keyring.getAwsKms() != null) {
            out.add("aws-kms");
        } else if (keyring.getAwsKmsMrk() != null) {
            out.add("aws-kms-mrk");
        } else if (keyring.getAwsKmsMultiKeyring() != null) {
            out.add("aws-kms-multi");
        } else if (keyring.getAwsKmsMrkMultiKeyring() != null) {
            out.add("aws-kms-mrk-multi");
        } else if (keyring.getAwsKmsDiscovery() != null) {
            out.add("aws-kms-discovery");
        } else if (keyring.getAwsKmsMrkDiscovery() != null) {
            out.add("aws-kms-mrk-discovery");
        } else if (keyring.getAwsKmsRsa() != null) {
            out.add("aws-kms-rsa");
        } else if (keyring.getAwsKmsHierarchical() != null) {
            out.add("hierarchical");
        } else if (keyring.getMulti() != null) {
            out.add("multi");
            addKeyringFeatures(keyring.getMulti().getGenerator(), out);
            if (keyring.getMulti().hasChildKeyrings()) {
                for (Keyring child : keyring.getMulti().getChildKeyrings()) {
                    addKeyringFeatures(child, out);
                }
            }
        }
    }

    private static Set<String> union(Set<String> a, Set<String> b) {
        Set<String> out = new LinkedHashSet<>(a);
        out.addAll(b);
        return Set.copyOf(out);
    }

    private static Keyring awsKmsKeyring(String kmsKeyId) {
        return Keyring.builder()
            .awsKms(AwsKmsKeyringConfig.builder().kmsKeyId(kmsKeyId).build())
            .build();
    }

    private static Keyring awsKmsMrkKeyring(String kmsKeyId) {
        return Keyring.builder()
            .awsKmsMrk(AwsKmsMrkKeyringConfig.builder().kmsKeyId(kmsKeyId).build())
            .build();
    }

    private static Keyring awsKmsMultiKeyring(String generator, List<String> childKeyIds) {
        return Keyring.builder()
            .awsKmsMultiKeyring(AwsKmsMultiKeyringConfig.builder()
                .generator(generator)
                .kmsKeyIds(childKeyIds)
                .build())
            .build();
    }

    private static Keyring awsKmsMrkMultiKeyring(String generator, List<String> childKeyIds) {
        return Keyring.builder()
            .awsKmsMrkMultiKeyring(AwsKmsMrkMultiKeyringConfig.builder()
                .generator(generator)
                .kmsKeyIds(childKeyIds)
                .build())
            .build();
    }

    private static Keyring awsKmsRsaKeyring(String kmsKeyId, KmsRsaEncryptionAlgorithm algorithm) {
        // No publicKey supplied: the Language_Server fetches it once from KMS via
        // kms:GetPublicKey at construction (design "KMS keyring wiring").
        return Keyring.builder()
            .awsKmsRsa(AwsKmsRsaKeyringConfig.builder()
                .kmsKeyId(kmsKeyId)
                .encryptionAlgorithm(algorithm)
                .build())
            .build();
    }

    private static Keyring awsKmsDiscoveryKeyring() {
        // A plain discovery keyring (no discovery filter): decrypt-only, region
        // resolved from the ambient AWS region the Tests configured.
        return Keyring.builder()
            .awsKmsDiscovery(AwsKmsDiscoveryKeyringConfig.builder().build())
            .build();
    }

    // -----------------------------------------------------------------------
    // Online AWS KMS Hierarchical keyring scenario (hierarchical Feature).
    // -----------------------------------------------------------------------

    /**
     * Build the online hierarchical keyring round-trip scenario from a resolved
     * {@link HierarchicalRuntimeConfig}. The branch key material lives in the named
     * DynamoDB key store and is wrapped by the configured KMS key; encrypt and
     * decrypt use the same key store, so the round trip is compatible. Requires the
     * {@code hierarchical} Feature so the matrix runs it only over pairs whose
     * endpoints build the hierarchical keyring.
     */
    private static Scenario hierarchicalScenario(HierarchicalRuntimeConfig cfg) {
        return new Scenario(
            "awsKmsHierarchical",
            require(defaultCmm(hierarchicalKeyring(cfg))),
            null,
            List.of(),
            null,
            Set.of("hierarchical"));
    }

    private static Keyring hierarchicalKeyring(HierarchicalRuntimeConfig cfg) {
        return Keyring.builder()
            .awsKmsHierarchical(AwsKmsHierarchicalKeyringConfig.builder()
                .branchKeyId(cfg.branchKeyId())
                .keyStoreTableName(cfg.keyStoreTableName())
                .logicalKeyStoreName(cfg.logicalKeyStoreName())
                .kmsKeyArn(cfg.kmsKeyArn())
                .ttlSeconds(cfg.ttlSeconds())
                .build())
            .build();
    }

    // -----------------------------------------------------------------------
    // CMM builders.
    // -----------------------------------------------------------------------

    private static CryptographicMaterialsManager defaultCmm(Keyring keyring) {
        return CryptographicMaterialsManager.builder()
            .defaultMember(DefaultCmmConfig.builder().keyring(keyring).build())
            .build();
    }

    private static CryptographicMaterialsManager requiredEcCmm(
        CryptographicMaterialsManager underlying, List<String> requiredKeys) {
        return CryptographicMaterialsManager.builder()
            .requiredEncryptionContext(RequiredEncryptionContextCmmConfig.builder()
                .underlyingCMM(underlying)
                .requiredEncryptionContextKeys(requiredKeys)
                .build())
            .build();
    }

    /** Wrap a CMM in a client config that requires commitment on encrypt+decrypt. */
    private static ESDKClientConfig require(CryptographicMaterialsManager cmm) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.REQUIRE_ENCRYPT_REQUIRE_DECRYPT)
            .cmm(cmm)
            .build();
    }

    /** Wrap a CMM in a client config that forbids commitment (non-committing suites). */
    private static ESDKClientConfig forbid(CryptographicMaterialsManager cmm) {
        return ESDKClientConfig.builder()
            .commitmentPolicy(ESDKCommitmentPolicy.FORBID_ENCRYPT_ALLOW_DECRYPT)
            .cmm(cmm)
            .build();
    }

    // -----------------------------------------------------------------------
    // Keyring builders.
    // -----------------------------------------------------------------------

    private static Keyring rawAesKeyring() {
        return Keyring.builder()
            .rawAes(RawAesKeyringConfig.builder()
                .keyNamespace(KEY_NAMESPACE)
                .keyName(KEY_NAME)
                .wrappingKey(ByteBuffer.wrap(WRAPPING_KEY_32.clone()))
                .wrappingAlg(AesWrappingAlg.ALG_AES256_GCM_IV12_TAG16)
                .build())
            .build();
    }

    private static Keyring rawAesKeyringB() {
        return Keyring.builder()
            .rawAes(RawAesKeyringConfig.builder()
                .keyNamespace(KEY_NAMESPACE)
                .keyName(KEY_NAME_B)
                .wrappingKey(ByteBuffer.wrap(WRAPPING_KEY_32_B.clone()))
                .wrappingAlg(AesWrappingAlg.ALG_AES256_GCM_IV12_TAG16)
                .build())
            .build();
    }

    private static Keyring rawRsaKeyring() {
        return Keyring.builder()
            .rawRsa(RawRsaKeyringConfig.builder()
                .keyNamespace(KEY_NAMESPACE)
                .keyName(RSA_KEY_NAME)
                .paddingScheme(PaddingScheme.OAEP_SHA256_MGF1)
                .publicKey(ByteBuffer.wrap(RSA_KEY_PAIR.publicPem()))
                .privateKey(ByteBuffer.wrap(RSA_KEY_PAIR.privatePem()))
                .build())
            .build();
    }

    private static Keyring multiKeyring(Keyring generator, List<Keyring> children) {
        return Keyring.builder()
            .multi(MultiKeyringConfig.builder()
                .generator(generator)
                .childKeyrings(children)
                .build())
            .build();
    }

    // -----------------------------------------------------------------------
    // RSA key-pair generation (offline; done once).
    // -----------------------------------------------------------------------

    private record PemKeyPair(byte[] publicPem, byte[] privatePem) {
    }

    private static PemKeyPair generateRsaPemKeyPair() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048);
            KeyPair keyPair = generator.generateKeyPair();
            byte[] publicPem = pem("PUBLIC KEY", keyPair.getPublic().getEncoded());
            byte[] privatePem = pem("PRIVATE KEY", keyPair.getPrivate().getEncoded());
            return new PemKeyPair(publicPem, privatePem);
        } catch (Exception e) {
            throw new IllegalStateException("failed to generate an offline RSA key pair", e);
        }
    }

    /** An EC key pair: the PEM private key (PKCS#8) and the DER public key (X.509). */
    private record EcKeyPair(byte[] privatePem, byte[] publicDer) {
    }

    private static EcKeyPair generateEcKeyPair(String curve) {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec(curve));
            KeyPair keyPair = generator.generateKeyPair();
            return new EcKeyPair(pem("PRIVATE KEY", keyPair.getPrivate().getEncoded()),
                keyPair.getPublic().getEncoded());
        } catch (Exception e) {
            throw new IllegalStateException("failed to generate an offline " + curve + " key pair", e);
        }
    }

    /** Wrap DER bytes in a PEM block ({@code -----BEGIN <type>-----} ... 64-col base64). */
    private static byte[] pem(String type, byte[] der) {
        String base64 = Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.US_ASCII))
            .encodeToString(der);
        String block = "-----BEGIN " + type + "-----\n"
            + base64 + "\n"
            + "-----END " + type + "-----\n";
        return block.getBytes(StandardCharsets.UTF_8);
    }
}
