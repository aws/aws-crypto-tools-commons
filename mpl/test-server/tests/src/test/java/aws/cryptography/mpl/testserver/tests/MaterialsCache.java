package aws.cryptography.mpl.testserver.tests;

import aws.cryptography.mpl.testserver.client.client.MPLTestServerClient;
import aws.cryptography.mpl.testserver.client.model.AlgorithmSuiteId;
import aws.cryptography.mpl.testserver.client.model.CacheEntry;
import aws.cryptography.mpl.testserver.client.model.CacheMaterials;
import aws.cryptography.mpl.testserver.client.model.DeleteCacheEntryInput;
import aws.cryptography.mpl.testserver.client.model.EncryptionMaterials;
import aws.cryptography.mpl.testserver.client.model.GetCacheEntryInput;
import aws.cryptography.mpl.testserver.client.model.PutCacheEntryInput;
import aws.cryptography.mpl.testserver.client.model.UpdateUsageMetadataInput;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * A materials cache that a language's MPL created, and its four operations.
 *
 * <p>The cache lives in that language's test server; this object holds the ID the server gave it.
 * Each entry that a test puts holds encryption materials whose encryption context names the put,
 * under {@link #PUT_KEY}, so a test can tell which put an entry came from.
 *
 * <p>These calls are never sent twice: a call that a dropped connection ends is an error,
 * so a stateful check sees exactly the calls the cache got.
 */
final class MaterialsCache {

    /** The encryption context key whose value names the put that made an entry. */
    static final String PUT_KEY = "put";

    private final MPLTestServerClient testServer;
    private final String cacheId;

    MaterialsCache(MPLTestServerClient testServer, String cacheId) {
        this.testServer = testServer;
        this.cacheId = cacheId;
    }

    /** What a get returns: the put that made the entry, its times in epoch seconds, and its usage. */
    record Entry(String put, long creationTime, long expiryTime, int messagesUsed, int bytesUsed) {
    }

    /** PutCacheEntry of materials named {@code put}. Times are epoch seconds. */
    void put(String identifier, String put, long creationTime, long expiryTime, int messagesUsed, int bytesUsed) {
        EncryptionMaterials materials = EncryptionMaterials.builder()
            .algorithmSuiteId(AlgorithmSuiteId.ALG_AES_256_GCM_IV12_TAG16_NO_KDF)
            .encryptionContext(Map.of(PUT_KEY, put))
            .encryptedDataKeys(List.of())
            .requiredEncryptionContextKeys(List.of())
            .build();
        testServer.putCacheEntry(PutCacheEntryInput.builder()
            .cacheId(cacheId)
            .identifier(bytes(identifier))
            .materials(CacheMaterials.builder().encryption(materials).build())
            .creationTime(creationTime)
            .expiryTime(expiryTime)
            .messagesUsed(messagesUsed)
            .bytesUsed(bytesUsed)
            .build());
    }

    /** GetCacheEntry: the entry, or empty on a cache miss. */
    Optional<Entry> get(String identifier) {
        CacheEntry entry = testServer.getCacheEntry(GetCacheEntryInput.builder()
            .cacheId(cacheId)
            .identifier(bytes(identifier))
            .build()).getEntry();
        if (entry == null) {
            return Optional.empty();
        }
        EncryptionMaterials materials = entry.getMaterials().getValue();
        return Optional.of(new Entry(materials.getEncryptionContext().get(PUT_KEY),
            entry.getCreationTime(), entry.getExpiryTime(), entry.getMessagesUsed(), entry.getBytesUsed()));
    }

    /** DeleteCacheEntry. */
    void delete(String identifier) {
        testServer.deleteCacheEntry(DeleteCacheEntryInput.builder()
            .cacheId(cacheId)
            .identifier(bytes(identifier))
            .build());
    }

    /** UpdateUsageMetadata: one more message of {@code bytesUsed} bytes. */
    void updateUsageMetadata(String identifier, int bytesUsed) {
        testServer.updateUsageMetadata(UpdateUsageMetadataInput.builder()
            .cacheId(cacheId)
            .identifier(bytes(identifier))
            .bytesUsed(bytesUsed)
            .build());
    }

    private static ByteBuffer bytes(String identifier) {
        return ByteBuffer.wrap(identifier.getBytes(StandardCharsets.UTF_8));
    }
}
