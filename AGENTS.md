## Documentation consistency

- Keep all project documents synchronized and consistent with each other.
- Treat existing upstream documents as the source of truth for new documents.
- New documents must not contradict or break the established structure, terminology, or decisions of existing documents.
- Report inconsistencies instead of silently modifying upstream documents.

## OpenSpec and implementation

- Read and follow the shared project constraints in `openspec/config.yaml` even outside OpenSpec. Consult the applicable sources under `doc/` before planning or coding.
- For OpenSpec work, use the CLI instructions for the current artifact or operation.
- For every behavior change, follow RED → GREEN → REFACTOR. Run the applicable unit, component, integration and end-to-end tests. Record the intended test failure before implementation and passing reruns afterward as specified in the config. Report blocked checks and leave them incomplete.
