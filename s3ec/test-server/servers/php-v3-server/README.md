# S3EC PHP v3 Test Server

This is the PHP V3 implementation of the S3ECTestServer framework. It provides a server implementation for testing S3 Encryption Client functionality.

## Overview

The S3ECPhpV3TestServer implements the S3ECTestServer service defined in the shared Smithy model. It provides endpoints for:

- Creating S3 Encryption Clients with session-based caching
- Putting objects with encryption
- Getting and decrypting objects

## Starting the Server

`make orchestrate` in `s3ec/test-server/` builds and starts this server along
with the other S3EC servers. The orchestrator clones aws-sdk-php and passes its
path in `TEST_SERVER_LIBRARY_DIR`, which `composer.json` reads.

To start it by hand against an aws-sdk-php checkout:

```bash
TEST_SERVER_LIBRARY_DIR=/path/to/aws-sdk-php composer install
php -S 127.0.0.1:8093 src/index.php
```

The server listens on `127.0.0.1:8093`. The v2 transition server in
`../php-v2-transition-server/` starts the same way on port `8099`.

## Available Endpoints

### Server Status
- **GET /** - Returns server status and available endpoints

### Client Management
- **POST /client** - Creates an S3EncryptionClient and caches it with session persistence
- **GET /cache** - Shows current session state and cached clients (for debugging)

### Object Operations
- **GET /object/{bucket}/{key}** - Handle GET requests using the S3EncryptionClient
- **PUT /object/{bucket}/{key}** - Handle PUT requests using the S3EncryptionClient

## Testing with curl

### Important: Session Cookie Management

To properly test the server and maintain session persistence, you **must** use cookies with curl:

#### First Request (creates session cookie):
```bash
curl -X POST http://localhost:8093/client \
  -H "Content-Type: application/json" \
  -v
```

#### Subsequent Requests (reuses session cookie):
```bash
curl -X POST http://localhost:8093/client \
  -H "Content-Type: application/json" \
  -v
```

#### Check Cache Status:
```bash
curl http://localhost:8093/cache \
  -b cookies.txt
```

#### Helpful Notes
- **Session Storage**: Client configurations are stored in `$_SESSION['s3ecCache']`
- **Object Recreation**: AWS SDK objects are recreated from stored configuration (they cannot be serialized)
AWS SDK obbjects cannot be serialized due to internal resources and closures.
- **Helper Function**: `getCachedClient($clientId)` retrieves and recreates clients from cache
- **Debugging**: Enhanced logging and `/cache` endpoint for troubleshooting
