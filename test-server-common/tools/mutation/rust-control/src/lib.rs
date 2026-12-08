// Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

//! The mutant switch for a repository with no `test-server-control` crate of its own,
//! such as the MPL's Dafny-generated Rust. mutate.py copies this crate into the
//! mutated copy and adds it to the library's and the server's dependencies.

pub mod mutant;
