# Ruby S3 Encryption Client Test Server

This is a Ruby implementation of the S3 Encryption Client test server
that provides an invariant interface around the S3 Encryption Client v3.
It's designed to work alongside other implementations of test servers for cross-language compatibility testing.

## Overview

The server provides a REST API that wraps the AWS S3 Encryption Client v3,
allowing tests to verify that all language implementations behave consistently.

## Endpoints

- `POST /client` - Create a new S3 encryption client instance
- `PUT /object/{bucket}/{key}` - Encrypt and store an object
- `GET /object/{bucket}/{key}` - Retrieve and decrypt an object
- `GET /health` - Health check endpoint

## Configuration

The server listens on `127.0.0.1`, on the port in `PORT` (default **8092**).

## Setup

`make orchestrate` in `s3ec/test-server/` installs and starts this server with
the other S3EC servers. The orchestrator clones aws-sdk-ruby and passes its
path in `TEST_SERVER_LIBRARY_DIR`, which the `Gemfile` reads.

To start it by hand against an aws-sdk-ruby checkout:

```bash
export TEST_SERVER_LIBRARY_DIR=/path/to/aws-sdk-ruby
bundle install
PORT=8092 bundle exec ruby app.rb
```

## Usage

The server is designed to be used by the Java test suite in `test-server/java-tests/`.
The tests will automatically discover and use this server for cross-language compatibility testing.

### Environment Variables

- `TEST_SERVER_KMS_KEY_ARN` - KMS key ARN for encryption (defaults to test key)
- `TEST_SERVER_S3_BUCKET` - S3 bucket for testing (defaults to test bucket)

## Architecture

- `app.rb` - Main Sinatra application
- `lib/client_manager.rb` - Manages S3 encryption client instances
- `lib/metadata_utils.rb` - Handles metadata serialization/deserialization
- `lib/error_handlers.rb` - Smithy-compliant error responses

## Error Handling

The server returns errors in the format expected by the Smithy model:

- `GenericServerError` - Internal server errors
- `S3EncryptionClientError` - Errors from the S3 Encryption Client

## Compatibility

This server is compatible with:

- S3 Encryption Client v3
- Legacy v1 clients (when `enableLegacyWrappingAlgorithms` is true)
- Legacy v2 clients (when `???` is true)
- Cross-language testing with other implementations
