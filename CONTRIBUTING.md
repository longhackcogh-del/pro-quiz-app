# Contributing

Read the [setup](README.md#run-locally) and [architecture](docs/ARCHITECTURE.md). Use Node.js 24 and development databases, never production records or users' private documents.

1. Create a descriptive branch and keep changes scoped.
2. Preserve standard import, practice and account isolation.
3. Include an anonymized reproduction and an appropriate regression test for bug fixes.
4. Run relevant tests and the full suite before opening a pull request. Report skipped browser or PostgreSQL checks explicitly.
5. Explain resulting behavior, verification, tradeoffs and remaining limitations.

Do not commit credentials, uploads, databases or diagnostics containing personal information. Real AI experiments need explicit budget approval and are separate from routine tests.

Source evidence, AI proposals, selection and confirmation are distinct states. Do not silently confirm answers, discard unsupported questions or overwrite manual edits.

AI assistance is permitted; review changes and report what was actually verified. Do not invent benchmarks, user counts or model-accuracy claims. Follow [SECURITY.md](SECURITY.md) for vulnerabilities rather than publishing exploit details in an issue.
