# GitHub Actions setup and troubleshooting

- **Checkout returns 403 or “Repository not found”.** Check the CLI repository in the workflow, the commit pin, and the source-read token’s repository access. A token issued to the repository that runs the workflow has access to that repository by default.
- **The job does not start.** Confirm the workflow exists on the default branch and the GitHub Release was published. Check the job’s Environment protection rules.
- **Preflight reports a contract mismatch.** Compare the Environment variables with `digitalownership v2 preflight --account` against the same API. Update the Registry pin after a Registry cutover.
- **Preflight or registration reports an inactive key.** Check the exact encrypted key with `preflight --device-file "$DEVICE_FILE" --role delegated`. A replacement Directory needs fresh device authorization.
- **A person must approve every release.** Use the [reviewed Pipeline flow](../../docs/registration.md#reviewed-registration-in-the-browser).
- **Set secrets and variables in bulk.** Run [the GitHub CLI helper](configure-v2-environment.sh) with `--help` after authenticating with `gh auth login`. Pass the repository, Environment, device file, and current contract addresses. Set `DIGITALOWNERSHIP_CLI_REF` separately in GitHub.
