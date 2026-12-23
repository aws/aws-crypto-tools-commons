# C++ S3 Encryption Test Server

Minimal C++ implementation of the S3 Encryption test server.

## Dependencies

- AWS SDK for C++ (aws-sdk-cpp), with its submodules
- libmicrohttpd
- nlohmann/json
- libuuid (Linux only; macOS has it built in)

On macOS:

```bash
brew install cmake libmicrohttpd nlohmann-json
```

On Ubuntu:

```bash
sudo apt-get install cmake pkg-config libcurl4-openssl-dev libssl-dev zlib1g-dev \
  uuid-dev libmicrohttpd-dev nlohmann-json3-dev
```

## Build

`make orchestrate` in `s3ec/test-server/` builds and starts this server with
the other S3EC servers. The orchestrator clones aws-sdk-cpp, initializes its
submodules, and passes its path as `-DTEST_SERVER_LIBRARY_DIR`.

To build by hand against an aws-sdk-cpp checkout:

```bash
git -C /path/to/aws-sdk-cpp submodule update --init --recursive
cmake -S . -B build -DTEST_SERVER_LIBRARY_DIR=/path/to/aws-sdk-cpp
cmake --build build --target s3ec-server --parallel
```

## Run

```bash
build/s3ec-server 8091
```

The server listens on `127.0.0.1`, on the port given as the first argument
(default 8091).

## API Endpoints

- `POST /client` - Create S3 encryption client
- `GET /object/{bucket}/{key}` - Get encrypted object  
- `PUT /object/{bucket}/{key}` - Put encrypted object