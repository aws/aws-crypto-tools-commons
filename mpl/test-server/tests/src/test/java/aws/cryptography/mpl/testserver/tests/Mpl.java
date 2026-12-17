package aws.cryptography.mpl.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;

import aws.cryptography.mpl.testserver.client.client.MPLTestServerClient;
import aws.cryptography.mpl.testserver.client.model.AesWrappingAlg;
import aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId;
import aws.cryptography.mpl.testserver.client.model.CreateAwsKmsHierarchicalKeyringInput;
import aws.cryptography.mpl.testserver.client.model.CreateCryptographicMaterialsCacheInput;
import aws.cryptography.mpl.testserver.client.model.CreateDefaultCmmInput;
import aws.cryptography.mpl.testserver.client.model.CreateKeyStoreClientInput;
import aws.cryptography.mpl.testserver.client.model.CreateRawAesKeyringInput;
import aws.cryptography.mpl.testserver.client.model.CreateRequiredEncryptionContextCmmInput;
import aws.cryptography.mpl.testserver.client.model.CreateStaticKeyringInput;
import aws.cryptography.mpl.testserver.client.model.DecryptionMaterials;
import aws.cryptography.mpl.testserver.client.model.EncryptionMaterials;
import aws.cryptography.mpl.testserver.client.model.KmsConfiguration;
import aws.cryptography.mpl.testserver.client.model.StaticBranchKeyIdSupplier;
import aws.cryptography.testserver.tests.ExpectedError;
import aws.cryptography.testserver.tests.KnownBugGate;
import aws.cryptography.testserver.tests.LanguageServerTarget;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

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

    /** Start building a Required Encryption Context CMM. */
    RequiredEncryptionContextCmmBuilder requiredEncryptionContextCmm() {
        throwUnresolvedFailure();
        return new RequiredEncryptionContextCmmBuilder();
    }

    /** The settings of a Required Encryption Context CMM. {@link #create()} sends them to the MPL. */
    final class RequiredEncryptionContextCmmBuilder {
        private final CreateRequiredEncryptionContextCmmInput.Builder input =
            CreateRequiredEncryptionContextCmmInput.builder();

        private RequiredEncryptionContextCmmBuilder() {
        }

        /** The CMM that this CMM gets materials from. This MPL must have created it. */
        RequiredEncryptionContextCmmBuilder underlyingCmm(Cmm underlyingCmm) {
            input.underlyingCmmId(underlyingCmm.id());
            return this;
        }

        /** The keyring of the Default CMM that this CMM gets materials from. This MPL must have created it. */
        RequiredEncryptionContextCmmBuilder keyring(Keyring keyring) {
            input.keyringId(keyring.id());
            return this;
        }

        RequiredEncryptionContextCmmBuilder requiredEncryptionContextKeys(List<String> requiredEncryptionContextKeys) {
            input.requiredEncryptionContextKeys(requiredEncryptionContextKeys);
            return this;
        }

        /** Create the CMM, which must succeed. */
        Cmm create() {
            CreateRequiredEncryptionContextCmmInput request = input.build();
            return new Cmm(Mpl.this, MplTestServerClients.withRetry(() ->
                testServer().createRequiredEncryptionContextCmm(request)).getCmmId());
        }

        /**
         * Create the CMM, which must succeed unless this language's bug-config.json lists {@code bugId}.
         * When it lists {@code bugId} and the call fails, the test stops here as a skip.
         * When it lists {@code bugId} and the call succeeds, the test fails, because the entry is out of date.
         */
        Cmm createUnlessKnownBug(String bugId) {
            throwUnresolvedFailure();
            CreateRequiredEncryptionContextCmmInput request = input.build();
            AtomicReference<String> cmmId = new AtomicReference<>();
            KnownBugGate.gateDeclared(bugId, languageServer(), () -> cmmId.set(assertDoesNotThrow(() ->
                MplTestServerClients.withRetry(() ->
                    testServer().createRequiredEncryptionContextCmm(request)).getCmmId())));
            return new Cmm(Mpl.this, cmmId.get());
        }

        /** Create the CMM, which must fail with any error. */
        FailureCheck createFails() {
            return createFailsWith(null);
        }

        /** Create the CMM, which must fail with {@code expected}. */
        FailureCheck createFailsWith(ExpectedError expected) {
            CreateRequiredEncryptionContextCmmInput request = input.build();
            return FailureCheck.run(Mpl.this, () -> MplTestServerClients.withRetry(() ->
                testServer.createRequiredEncryptionContextCmm(request)), expected);
        }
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
