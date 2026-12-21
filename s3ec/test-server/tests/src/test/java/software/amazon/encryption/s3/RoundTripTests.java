/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */
package software.amazon.encryption.s3;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static software.amazon.encryption.s3.TestUtils.*;

import aws.cryptography.testserver.tests.FeatureGate;
import aws.cryptography.testserver.tests.LanguageServerRegistry;
import aws.cryptography.testserver.tests.TargetPair;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import software.amazon.encryption.s3.client.S3ECTestServerClient;
import software.amazon.encryption.s3.model.CommitmentPolicy;
import software.amazon.encryption.s3.model.CreateClientInput;
import software.amazon.encryption.s3.model.EncryptionAlgorithm;
import software.amazon.encryption.s3.model.GetObjectInput;
import software.amazon.encryption.s3.model.GetObjectOutput;
import software.amazon.encryption.s3.model.KeyMaterial;
import software.amazon.encryption.s3.model.PutObjectInput;
import software.amazon.encryption.s3.model.S3ECConfig;

/** Objects encrypted by one Language_Server decrypt in another, across every pair. */
public class RoundTripTests {

    static List<TargetPair> pairs() {
        return LanguageServerRegistry.shared().pairs();
    }

    @ParameterizedTest(name = "[aws-kms] round-trip {0}")
    @MethodSource("pairs")
    void crossLanguageTestKms(TargetPair pair) {
        FeatureGate.require(Set.of("aws-kms"), pair);

        S3ECTestServerClient encClient = testServerClientFor(pair.encryptEndpoint());
        S3ECTestServerClient decClient = testServerClientFor(pair.decryptEndpoint());
        final String objectKey = appendTestSuffix("cross-lang-test-key-" + pair.encryptTarget());
        final String input = "simple-test-input";

        S3ECConfig config = S3ECConfig.builder()
            .keyMaterial(KeyMaterial.builder().kmsKeyId(KMS_KEY_ARN).build())
            .commitmentPolicy(CommitmentPolicy.FORBID_ENCRYPT_ALLOW_DECRYPT)
            .encryptionAlgorithm(EncryptionAlgorithm.ALG_AES_256_GCM_IV12_TAG16_NO_KDF)
            .build();

        String encClientId = withRetry(() -> encClient.createClient(
            CreateClientInput.builder().config(config).build())).getClientId();
        withRetry(() -> encClient.putObject(PutObjectInput.builder()
            .clientID(encClientId)
            .bucket(BUCKET)
            .key(objectKey)
            .body(ByteBuffer.wrap(input.getBytes(StandardCharsets.UTF_8)))
            .build()));

        String decClientId = withRetry(() -> decClient.createClient(
            CreateClientInput.builder().config(config).build())).getClientId();
        GetObjectOutput output = withRetry(() -> decClient.getObject(GetObjectInput.builder()
            .clientID(decClientId)
            .bucket(BUCKET)
            .key(objectKey)
            .build()));

        assertEquals(input, StandardCharsets.UTF_8.decode(output.getBody()).toString(),
            "Encryption in " + pair.encryptTarget() + " failed to decrypt in " + pair.decryptTarget());
    }
}
