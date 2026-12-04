# GitHub Actions setup and troubleshooting

- **Checkout fails.** Check that the pinned commit exists in the public `squaredant/digitalownership-cli` repository. The template uses GitHub's default workflow token with read access.
- **The job does not start.** Confirm the workflow exists on the default branch and the GitHub Release was published. Check the job’s Environment protection rules.
- **Preflight reports a contract mismatch.** Compare the Environment variables with `digitalownership v2 preflight --account` against the same API. Update the Registry pin after a Registry cutover.
- **Preflight or registration reports an inactive key.** Check the exact encrypted key with `preflight --device-file "$DEVICE_FILE" --role delegated`. A replacement Directory needs fresh device authorization.
- **A person must approve every release.** Use the [reviewed Pipeline flow](../../docs/registration.md#reviewed-registration-in-the-browser).
- **Set secrets and variables in bulk.** Run [the GitHub CLI helper](configure-v2-environment.sh) with `--help` after authenticating with `gh auth login`. Pass the repository, Environment, device file, and current contract addresses. Set `DIGITALOWNERSHIP_CLI_REF` separately in GitHub.
