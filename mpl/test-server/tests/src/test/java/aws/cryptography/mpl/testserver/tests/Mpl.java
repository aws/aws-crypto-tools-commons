package aws.cryptography.mpl.testserver.tests;

import aws.cryptography.mpl.testserver.client.client.MPLTestServerClient;
import aws.cryptography.mpl.testserver.client.model.AesWrappingAlg;
import aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId;
import aws.cryptography.mpl.testserver.client.model.CreateAwsKmsDiscoveryKeyringInput;
import aws.cryptography.mpl.testserver.client.model.CreateAwsKmsHierarchicalKeyringInput;
import aws.cryptography.mpl.testserver.client.model.CreateAwsKmsKeyringInput;
import aws.cryptography.mpl.testserver.client.model.CreateCryptographicMaterialsCacheInput;
import aws.cryptography.mpl.testserver.client.model.CreateDefaultCmmInput;
import aws.cryptography.mpl.testserver.client.model.CreateKeyStoreClientInput;
import aws.cryptography.mpl.testserver.client.model.CreateRawAesKeyringInput;
import aws.cryptography.mpl.testserver.client.model.CreateStaticKeyringInput;
import aws.cryptography.mpl.testserver.client.model.DecryptionMaterials;
import aws.cryptography.mpl.testserver.client.model.DiscoveryFilter;
import aws.cryptography.mpl.testserver.client.model.EncryptionMaterials;
import aws.cryptography.mpl.testserver.client.model.KmsClientConfig;
import aws.cryptography.mpl.testserver.client.model.KmsConfiguration;
import aws.cryptography.mpl.testserver.client.model.StaticBranchKeyIdSupplier;
import aws.cryptography.testserver.tests.ExpectedError;
import aws.cryptography.testserver.tests.LanguageServerTarget;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.Map;

/**
 * One language's MPL, as a {@link KeyringTest} sees it.
 *
 * <p>Each call goes over HTTP to that language's test server, which runs it on its MPL.
 * {@link MplTestServerClients#withRetry} sends a call again only when the connection dropped.
 * An error from the MPL is never retried.
 */
final class Mpl {

    private final LanguageServerTarget languageServer;
    private final MPLTestServerClient testServer;
    /** The test class's suite and encryption context, or null when it sets none. */
    private final KeyringTestDefaults defaults;
    /** A failed {@link FailureCheck} that the test has not yet marked with a known bug, or null. */
    private FailureCheck unresolved;

    /**
     * @throws org.opentest4j.TestAbortedException in a dry run, which stops the test here
     */
    Mpl(LanguageServerTarget languageServer, KeyringTestDefaults defaults) {
        this.languageServer = languageServer;
        this.testServer = MplTestServerClients.forEndpoint(languageServer.endpoint());
        this.defaults = defaults;
    }

    /** The language server, such as rust-v1, whose MPL runs the calls. */
    LanguageServerTarget languageServer() {
        return languageServer;
    }

    /** The test server client, for the {@link Keyring} calls. */
    MPLTestServerClient testServer() {
        throwUnresolvedFailure();
        return testServer;
    }

    /** Start building a Raw AES keyring. */
    RawAesKeyringBuilder rawAesKeyring() {
        throwUnresolvedFailure();
        return new RawAesKeyringBuilder();
    }

    /** Start building an AWS KMS keyring. */
    AwsKmsKeyringBuilder awsKmsKeyring() {
        throwUnresolvedFailure();
        return new AwsKmsKeyringBuilder();
    }

    /** Start building an AWS KMS discovery keyring. */
    AwsKmsDiscoveryKeyringBuilder awsKmsDiscoveryKeyring() {
        throwUnresolvedFailure();
        return new AwsKmsDiscoveryKeyringBuilder();
    }

    /**
     * Throw the failure of a {@link FailureCheck} that the test did not mark with
     * {@link FailureCheck#unlessKnownBug}.
     * Each MPL call runs this first, and so does the end of the test.
     */
    void throwUnresolvedFailure() {
        FailureCheck check = unresolved;
        unresolved = null;
        if (check != null) {
            check.throwIfFailed();
        }
    }

    /** Keep {@code check}, which failed, until the test marks it with a known bug or makes another MPL call. */
    void keepUnresolved(FailureCheck check) {
        unresolved = check;
    }

    /** The test has decided {@code check}, so its failure is no longer kept here. */
    void forgetUnresolved(FailureCheck check) {
        if (unresolved == check) {
            unresolved = null;
        }
    }

    /** New encryption materials with the test class's suite and encryption context, and no data key yet. */
    EncryptionMaterials newEncryptionMaterials() {
        return newEncryptionMaterials(requireDefaults().algorithmSuite());
    }

    /** New encryption materials with {@code suite}, the test class's encryption context, and no data key yet. */
    EncryptionMaterials newEncryptionMaterials(AlgorithmSuiteId suite) {
        throwUnresolvedFailure();
        return Materials.newEncryptionMaterials(testServer, suite, requireDefaults().encryptionContext());
    }

    /** New encryption materials with the test class's suite, {@code encryptionContext}, and no data key yet. */
    EncryptionMaterials newEncryptionMaterials(Map<String, String> encryptionContext) {
        throwUnresolvedFailure();
        return Materials.newEncryptionMaterials(testServer, requireDefaults().algorithmSuite(), encryptionContext);
    }

    /** New decryption materials with the test class's suite and encryption context, and no data key yet. */
    DecryptionMaterials newDecryptionMaterials() {
        return newDecryptionMaterials(requireDefaults().algorithmSuite());
    }

    /** New decryption materials with {@code suite}, the test class's encryption context, and no data key yet. */
    DecryptionMaterials newDecryptionMaterials(AlgorithmSuiteId suite) {
        throwUnresolvedFailure();
        return Materials.newDecryptionMaterials(testServer, suite, requireDefaults().encryptionContext());
    }

    /** New decryption materials with the test class's suite, {@code encryptionContext}, and no data key yet. */
    DecryptionMaterials newDecryptionMaterials(Map<String, String> encryptionContext) {
        throwUnresolvedFailure();
        return Materials.newDecryptionMaterials(testServer, requireDefaults().algorithmSuite(), encryptionContext);
    }

    private KeyringTestDefaults requireDefaults() {
        if (defaults == null) {
            throw new IllegalStateException(
                "new materials need a suite and encryption context: implement KeyringTestDefaults in the test class");
        }
        return defaults;
    }

    /**
     * The settings of an AWS KMS keyring. {@link #create()} sends them to the MPL.
     * A setting that the test does not set reaches the MPL as missing.
     */
    final class AwsKmsKeyringBuilder {
        private final CreateAwsKmsKeyringInput.Builder input = CreateAwsKmsKeyringInput.builder();

        private AwsKmsKeyringBuilder() {
        }

        /** A key ARN, key ID, alias name or alias ARN. */
        AwsKmsKeyringBuilder kmsKeyId(String kmsKeyId) {
            input.kmsKeyId(kmsKeyId);
            return this;
        }

        /** How the test server builds the keyring's KMS client, such as {@link MockKms#client()}. */
        AwsKmsKeyringBuilder kmsClient(KmsClientConfig kmsClient) {
            input.kmsClient(kmsClient);
            return this;
        }

        AwsKmsKeyringBuilder grantTokens(List<String> grantTokens) {
            input.grantTokens(grantTokens);
            return this;
        }

        /** Create the keyring, which must succeed. */
        Keyring create() {
            CreateAwsKmsKeyringInput request = input.build();
            return new Keyring(Mpl.this, MplTestServerClients.withRetry(() ->
                testServer().createAwsKmsKeyring(request)).getKeyringId());
        }

        /** Create the keyring, which must fail with {@code expected}. */
        FailureCheck createFailsWith(ExpectedError expected) {
            CreateAwsKmsKeyringInput request = input.build();
            return FailureCheck.run(Mpl.this, () -> MplTestServerClients.withRetry(() ->
                testServer.createAwsKmsKeyring(request)), expected);
        }
    }

    /**
     * The settings of an AWS KMS discovery keyring. {@link #create()} sends them to the MPL.
     * A setting that the test does not set reaches the MPL as missing.
     * Setting the partition or the account IDs gives the keyring a discovery filter.
     */
    final class AwsKmsDiscoveryKeyringBuilder {
        private final CreateAwsKmsDiscoveryKeyringInput.Builder input = CreateAwsKmsDiscoveryKeyringInput.builder();
        /** Null until the test sets the partition or the account IDs. */
        private DiscoveryFilter.Builder discoveryFilter;

        private AwsKmsDiscoveryKeyringBuilder() {
        }

        /** How the test server builds the keyring's KMS client, such as {@link MockKms#client()}. */
        AwsKmsDiscoveryKeyringBuilder kmsClient(KmsClientConfig kmsClient) {
            input.kmsClient(kmsClient);
            return this;
        }

        /** The discovery filter's AWS partition, such as "aws". */
        AwsKmsDiscoveryKeyringBuilder discoveryFilterPartition(String partition) {
            discoveryFilter().partition(partition);
            return this;
        }

        /** The discovery filter's AWS accounts. */
        AwsKmsDiscoveryKeyringBuilder discoveryFilterAccountIds(List<String> accountIds) {
            discoveryFilter().accountIds(accountIds);
            return this;
        }

        AwsKmsDiscoveryKeyringBuilder grantTokens(List<String> grantTokens) {
            input.grantTokens(grantTokens);
            return this;
        }

        /** Create the keyring, which must succeed. */
        Keyring create() {
            CreateAwsKmsDiscoveryKeyringInput request = build();
            return new Keyring(Mpl.this, MplTestServerClients.withRetry(() ->
                testServer().createAwsKmsDiscoveryKeyring(request)).getKeyringId());
        }

        /** Create the keyring, which must fail with {@code expected}. */
        FailureCheck createFailsWith(ExpectedError expected) {
            CreateAwsKmsDiscoveryKeyringInput request = build();
            return FailureCheck.run(Mpl.this, () -> MplTestServerClients.withRetry(() ->
                testServer.createAwsKmsDiscoveryKeyring(request)), expected);
        }

        private DiscoveryFilter.Builder discoveryFilter() {
            if (discoveryFilter == null) {
                discoveryFilter = DiscoveryFilter.builder();
            }
            return discoveryFilter;
        }

        private CreateAwsKmsDiscoveryKeyringInput build() {
            if (discoveryFilter != null) {
                input.discoveryFilter(discoveryFilter.build());
            }
            return input.build();
        }
    }

    /** The settings of a Raw AES keyring. {@link #create()} sends them to the MPL. */
    final class RawAesKeyringBuilder {
        private final CreateRawAesKeyringInput.Builder input = CreateRawAesKeyringInput.builder();

        private RawAesKeyringBuilder() {
        }

        RawAesKeyringBuilder keyNamespace(String keyNamespace) {
            input.keyNamespace(keyNamespace);
            return this;
        }

        RawAesKeyringBuilder keyName(String keyName) {
            input.keyName(keyName);
            return this;
        }

        RawAesKeyringBuilder wrappingKey(byte[] wrappingKey) {
            input.wrappingKey(ByteBuffer.wrap(wrappingKey));
            return this;
        }

        RawAesKeyringBuilder wrappingAlg(AesWrappingAlg wrappingAlg) {
            input.wrappingAlg(wrappingAlg);
            return this;
        }

        /** Create the keyring, which must succeed. */
        Keyring create() {
            CreateRawAesKeyringInput request = input.build();
            return new Keyring(Mpl.this, MplTestServerClients.withRetry(() ->
                testServer().createRawAesKeyring(request)).getKeyringId());
        }

        /** Create the keyring, which must fail with any error. */
        FailureCheck createFails() {
            return createFailsWith(null);
        }

        /** Create the keyring, which must fail with {@code expected}. */
        FailureCheck createFailsWith(ExpectedError expected) {
            CreateRawAesKeyringInput request = input.build();
            return FailureCheck.run(Mpl.this, () -> MplTestServerClients.withRetry(() ->
                testServer.createRawAesKeyring(request)), expected);
        }
    }

    /**
     * A new Default CMM over a Raw AES keyring with {@link Cmm}'s fixed wrapping key.
     * Every language builds the same keyring this way, so one language's CMM decrypts another's EDKs.
     */
    Cmm defaultCmm() {
        Keyring keyring = rawAesKeyring()
            .keyNamespace(Cmm.NAMESPACE)
            .keyName(Cmm.KEY_NAME)
            .wrappingKey(Cmm.WRAPPING_KEY)
            .wrappingAlg(AesWrappingAlg.ALG_AES256_GCM_IV12_TAG16)
            .create();
        return defaultCmm(keyring);
    }

    /** A new Default CMM over {@code keyring}, which this MPL created. */
    Cmm defaultCmm(Keyring keyring) {
        CreateDefaultCmmInput request = CreateDefaultCmmInput.builder()
            .keyringId(keyring.id())
            .build();
        return new Cmm(this, MplTestServerClients.withRetry(() ->
            testServer().createDefaultCmm(request)).getCmmId());
    }

    /**
     * A static keyring, whose OnEncrypt returns {@code encryptionMaterials} and whose OnDecrypt returns
     * {@code decryptionMaterials}, whatever materials it gets.
     * A null argument leaves that call without materials to return.
     */
    Keyring staticKeyring(EncryptionMaterials encryptionMaterials, DecryptionMaterials decryptionMaterials) {
        CreateStaticKeyringInput.Builder input = CreateStaticKeyringInput.builder();
        if (encryptionMaterials != null) {
            input.encryptionMaterials(encryptionMaterials);
        }
        if (decryptionMaterials != null) {
            input.decryptionMaterials(decryptionMaterials);
        }
        CreateStaticKeyringInput request = input.build();
        return new Keyring(this, MplTestServerClients.withRetry(() ->
            testServer().createStaticKeyring(request)).getKeyringId());
    }

    /** Start building an AWS KMS Hierarchical keyring. */
    HierarchicalKeyringBuilder hierarchicalKeyring() {
        throwUnresolvedFailure();
        return new HierarchicalKeyringBuilder();
    }

    /** Start building a key store client, which a Hierarchical keyring reads branch keys from. */
    KeyStoreBuilder keyStore() {
        throwUnresolvedFailure();
        return new KeyStoreBuilder();
    }

    /**
     * Create a materials cache that Hierarchical keyrings in this language's test server can share.
     *
     * @return the ID that the test server gave the cache, for {@link HierarchicalKeyringBuilder#cacheId}
     */
    String sharedCache(int entryCapacity) {
        CreateCryptographicMaterialsCacheInput request = CreateCryptographicMaterialsCacheInput.builder()
            .entryCapacity(entryCapacity)
            .build();
        return MplTestServerClients.withRetry(() ->
            testServer().createCryptographicMaterialsCache(request)).getCacheId();
    }

    /** The settings of an AWS KMS Hierarchical keyring. {@link #create()} sends them to the MPL. */
    final class HierarchicalKeyringBuilder {
        private final CreateAwsKmsHierarchicalKeyringInput.Builder input =
            CreateAwsKmsHierarchicalKeyringInput.builder();

        private HierarchicalKeyringBuilder() {
        }

        /** The ID that {@link KeyStoreBuilder#create()} returned. */
        HierarchicalKeyringBuilder keyStoreId(String keyStoreId) {
            input.keyStoreId(keyStoreId);
            return this;
        }

        HierarchicalKeyringBuilder branchKeyId(String branchKeyId) {
            input.branchKeyId(branchKeyId);
            return this;
        }

        HierarchicalKeyringBuilder branchKeyIdSupplier(StaticBranchKeyIdSupplier branchKeyIdSupplier) {
            input.branchKeyIdSupplier(branchKeyIdSupplier);
            return this;
        }

        HierarchicalKeyringBuilder ttlSeconds(int ttlSeconds) {
            input.ttlSeconds(ttlSeconds);
            return this;
        }

        /** The ID that {@link Mpl#sharedCache} returned. */
        HierarchicalKeyringBuilder cacheId(String cacheId) {
            input.cacheId(cacheId);
            return this;
        }

        HierarchicalKeyringBuilder partitionId(String partitionId) {
            input.partitionId(partitionId);
            return this;
        }

        /** Create the keyring, which must succeed. */
        Keyring create() {
            CreateAwsKmsHierarchicalKeyringInput request = input.build();
            return new Keyring(Mpl.this, MplTestServerClients.withRetry(() ->
                testServer().createAwsKmsHierarchicalKeyring(request)).getKeyringId());
        }

        /** Create the keyring, which must fail with any error. */
        FailureCheck createFails() {
            return createFailsWith(null);
        }

        /** Create the keyring, which must fail with {@code expected}. */
        FailureCheck createFailsWith(ExpectedError expected) {
            CreateAwsKmsHierarchicalKeyringInput request = input.build();
            return FailureCheck.run(Mpl.this, () -> MplTestServerClients.withRetry(() ->
                testServer.createAwsKmsHierarchicalKeyring(request)), expected);
        }
    }

    /** The settings of a key store client. {@link #create()} sends them to the MPL. */
    final class KeyStoreBuilder {
        private final CreateKeyStoreClientInput.Builder input = CreateKeyStoreClientInput.builder();

        private KeyStoreBuilder() {
        }

        KeyStoreBuilder ddbTableName(String ddbTableName) {
            input.ddbTableName(ddbTableName);
            return this;
        }

        KeyStoreBuilder logicalKeyStoreName(String logicalKeyStoreName) {
            input.logicalKeyStoreName(logicalKeyStoreName);
            return this;
        }

        KeyStoreBuilder kmsConfiguration(KmsConfiguration kmsConfiguration) {
            input.kmsConfiguration(kmsConfiguration);
            return this;
        }

        KeyStoreBuilder kmsClientRegion(String kmsClientRegion) {
            input.kmsClientRegion(kmsClientRegion);
            return this;
        }

        KeyStoreBuilder ddbClientRegion(String ddbClientRegion) {
            input.ddbClientRegion(ddbClientRegion);
            return this;
        }

        /**
         * Create the key store client, which must succeed.
         *
         * @return the ID that the test server gave it, for {@link HierarchicalKeyringBuilder#keyStoreId}
         */
        String create() {
            CreateKeyStoreClientInput request = input.build();
            return MplTestServerClients.withRetry(() ->
                testServer().createKeyStoreClient(request)).getKeyStoreId();
        }
    }
}
