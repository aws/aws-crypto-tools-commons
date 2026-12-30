/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

package software.amazon.encryption.s3;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static software.amazon.encryption.s3.TestUtils.BUCKET;
import static software.amazon.encryption.s3.TestUtils.metadataMapToList;
import static software.amazon.encryption.s3.TestUtils.testServerClientFor;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import software.amazon.encryption.s3.TestUtils.LanguageServerTarget;
import software.amazon.encryption.s3.client.S3ECTestServerClient;
import software.amazon.encryption.s3.model.AdditionalDecryptionKeyMaterial;
import software.amazon.encryption.s3.model.CommitmentPolicy;
import software.amazon.encryption.s3.model.CreateClientInput;
import software.amazon.encryption.s3.model.EncryptionAlgorithm;
import software.amazon.encryption.s3.model.GetObjectInput;
import software.amazon.encryption.s3.model.KeyMaterial;
import software.amazon.encryption.s3.model.PutObjectInput;
import software.amazon.encryption.s3.model.S3ECConfig;
import software.amazon.encryption.s3.model.S3ECTestServerException;

/**
 * An S3 Encryption Client with an AES keyring, on one language's server.
 *
 * <p>The C++ S3EC takes the Materials Description on each PutObject and GetObject call, not on the keyring.
 * For a C++ server, this client sends it with every call.
 */
final class AesKeyringClient {

    private final S3ECTestServerClient server;
    private final String clientId;
    private final List<String> perCallMaterialsDescription;

    private AesKeyringClient(S3ECTestServerClient server, String clientId, List<String> perCallMaterialsDescription) {
        this.server = server;
        this.clientId = clientId;
        this.perCallMaterialsDescription = perCallMaterialsDescription;
    }

    static Builder builder(LanguageServerTarget language) {
        return new Builder(language);
    }

    void put(String objectKey, String body) {
        PutObjectInput.Builder input = PutObjectInput.builder()
            .clientID(clientId)
            .bucket(BUCKET)
            .key(objectKey)
            .body(ByteBuffer.wrap(body.getBytes(StandardCharsets.UTF_8)));
        if (perCallMaterialsDescription != null) {
            input.metadata(perCallMaterialsDescription);
        }
        server.putObject(input.build());
    }

    void putWithEncryptionContext(String objectKey, String body, Map<String, String> encryptionContext) {
        server.putObject(PutObjectInput.builder()
            .clientID(clientId)
            .bucket(BUCKET)
            .key(objectKey)
            .metadata(metadataMapToList(encryptionContext))
            .body(ByteBuffer.wrap(body.getBytes(StandardCharsets.UTF_8)))
            .build());
    }

    String get(String objectKey) {
        GetObjectInput.Builder input = GetObjectInput.builder()
            .clientID(clientId)
            .bucket(BUCKET)
            .key(objectKey);
        if (perCallMaterialsDescription != null) {
            input.metadata(perCallMaterialsDescription);
        }
        ByteBuffer body = server.getObject(input.build()).getBody();
        return StandardCharsets.UTF_8.decode(body).toString();
    }

    /**
     * Every server here proves only that a call failed, not which error it failed with,
     * and some report a library failure as a GenericServerError.
     */
    void getFails(String objectKey) {
        assertThrows(S3ECTestServerException.class, () -> get(objectKey), "GetObject of " + objectKey);
    }

    static final class Builder {
        private final LanguageServerTarget language;
        private byte[] wrappingKey;
        private Map<String, String> materialsDescription;
        private final List<Map.Entry<Map<String, String>, byte[]>> additionalDecryptionKeys = new ArrayList<>();
        private boolean legacyWrappingAlgorithms;
        private boolean legacyUnauthenticatedModes;
        private EncryptionAlgorithm encryptionAlgorithm = EncryptionAlgorithm.ALG_AES_256_GCM_IV12_TAG16_NO_KDF;

        private Builder(LanguageServerTarget language) {
            this.language = language;
        }

        Builder wrappingKey(byte[] wrappingKey) {
            this.wrappingKey = wrappingKey;
            return this;
        }

        Builder materialsDescription(Map<String, String> materialsDescription) {
            this.materialsDescription = materialsDescription;
            return this;
        }

        /** An AES key that OnDecrypt selects when the Materials Description in the decryption materials matches. */
        Builder additionalDecryptionKey(Map<String, String> materialsDescription, byte[] wrappingKey) {
            this.additionalDecryptionKeys.add(Map.entry(materialsDescription, wrappingKey));
            return this;
        }

        Builder legacyWrappingAlgorithms(boolean enabled) {
            this.legacyWrappingAlgorithms = enabled;
            return this;
        }

        Builder legacyUnauthenticatedModes(boolean enabled) {
            this.legacyUnauthenticatedModes = enabled;
            return this;
        }

        /** The algorithm suite to encrypt with; the commitment policy follows from it. */
        Builder encryptionAlgorithm(EncryptionAlgorithm encryptionAlgorithm) {
            this.encryptionAlgorithm = encryptionAlgorithm;
            return this;
        }

        /** Check that creating this client, or reading {@code objectKey} with it, fails. */
        FailureCheck createOrGetFails(String objectKey) {
            return FailureCheck.run(language, () -> create().get(objectKey), "CreateClient or GetObject of " + objectKey);
        }

        AesKeyringClient create() {
            S3ECTestServerClient server = testServerClientFor(language);
            KeyMaterial.Builder keyMaterial = KeyMaterial.builder()
                .aesKey(ByteBuffer.wrap(wrappingKey));
            if (materialsDescription != null) {
                keyMaterial.materialsDescription(materialsDescription);
            }
            if (!additionalDecryptionKeys.isEmpty()) {
                List<AdditionalDecryptionKeyMaterial> additional = new ArrayList<>();
                for (Map.Entry<Map<String, String>, byte[]> entry : additionalDecryptionKeys) {
                    additional.add(AdditionalDecryptionKeyMaterial.builder()
                        .materialsDescription(entry.getKey())
                        .aesKey(ByteBuffer.wrap(entry.getValue()))
                        .build());
                }
                keyMaterial.additionalDecryptionKeyMaterial(additional);
            }
            String clientId = server.createClient(CreateClientInput.builder()
                    .config(S3ECConfig.builder()
                        .keyMaterial(keyMaterial.build())
                        .commitmentPolicy(encryptionAlgorithm == EncryptionAlgorithm.ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY
                            ? CommitmentPolicy.REQUIRE_ENCRYPT_ALLOW_DECRYPT
                            : CommitmentPolicy.FORBID_ENCRYPT_ALLOW_DECRYPT)
                        .encryptionAlgorithm(encryptionAlgorithm)
                        .enableLegacyWrappingAlgorithms(legacyWrappingAlgorithms)
                        .enableLegacyUnauthenticatedModes(legacyUnauthenticatedModes)
                        .build())
                    .build())
                .getClientId();
            boolean perCall = language.getLanguageName().startsWith("CPP") && materialsDescription != null;
            return new AesKeyringClient(server, clientId, perCall ? metadataMapToList(materialsDescription) : null);
        }
    }
}
