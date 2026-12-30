# Deploy Orbit with prebuilt images

[中文](PREBUILT.md) · **English**

This bundle runs on Linux x86-64 servers and on Docker Desktop configured for Linux x86-64 containers. The target machine needs Docker Engine, the Docker Compose plugin with `up --wait` support, `tar`, and a SHA-256 verification tool. The bundle includes both the Orbit application image and the PostgreSQL 18 image, so you can start Orbit without access to container registries or npm. External features such as third-party model services still require network access to those services.

The examples below use a Linux shell. For a new installation, choose an empty directory and run `docker compose ls -a`. The default project name is `orbit-stack`. If an instance already exists, read [Upgrades and migration](#upgrades-and-migration) first. To try a separate instance on the same host, specify a new project name with `-p` on **every** Compose command and set `ORBIT_PORT` to an unused port in `.env`.

## First installation

Obtain the `.tar.gz` archive and its `.tar.gz.sha256` file from a trusted source. Place them in the same directory and substitute the actual release name below. If any step fails, stop and resolve the error before continuing.

```sh
release=Orbit-1.0.0-cloud-linux-amd64
sha256sum -c "$release.tar.gz.sha256" &&
  test ! -e "$release" &&
  tar -xzf "$release.tar.gz" &&
  cd "$release" &&
  sha256sum -c SHA256SUMS &&
  docker image load -i images.tar
```

Both images use dedicated tags that start with `localhost/orbit-cloud/`. See `compose.yaml` for the version and image IDs. The bundle uses the same ports, volumes, backup procedure, and restore procedure as a source deployment. The `source/` directory contains the matching Orbit source archive, and `source/debian/` contains source code for system components. You only need to load `images.tar` to deploy. Leave the component sources compressed. See [Third-party notices](../THIRD_PARTY_NOTICES.en.md) for licenses and sources.

For **local use**, start Orbit with the commands below. For **access from other devices**, configure the site and `.env` first as described in [HTTPS endpoint](../docs/DEPLOYMENT.en.md#https-endpoint). To offer Windows or CLI downloads on your site, [add the release files](../docs/DEPLOYMENT.en.md#client-downloads) separately. The bundle ships without a predefined team URL, user accounts, an initialized database, or client archives.

```sh
docker compose config --quiet &&
  docker compose up -d --pull never --no-build --wait &&
  docker compose ps -a
```

Wait for `db` and `app` to show `healthy` and for `init` to exit successfully. Open the [local home page](http://localhost:4380), adjusting the port if you changed it. Run the following command in a private terminal and follow the prompts to set the password for the platform administrator account, `admin`.

```sh
docker compose exec app npm run admin:password
```

Each project member registers and signs in with their own account. The Windows client and the CLI use the same server base URL. See the [Windows client guide](../docs/WINDOWS.en.md) and the [CLI guide](../docs/CLI.en.md).

## Upgrades and migration

Extract the new release into a fresh directory, verify its contents, and load the images. Check that the new release supports your current PostgreSQL major version. Ask all members to finish syncing, then follow [Persistent storage and backups](../docs/DEPLOYMENT.en.md#persistent-storage-and-backups). Backups contain account data and keys. Encrypt them before storing them.

- **Upgrade on the same host.** Record the current Compose project name and check `docker compose ls` and the deployment configuration. In the new directory, reuse the project name, configuration, and download directory. Verify the volume names. If you used `-p`, keep it on every Compose command. After stopping the old application and completing the backup, run the startup commands above from the new directory. Keep the old directory and the backup.
- **Restore on a new server.** Place the entire backup directory under `.local/backups/` in the new deployment directory. Run the [restore command](../docs/DEPLOYMENT.en.md#migration-and-restore) against empty volumes **before starting Orbit**. Starting Orbit first initializes a new database, and the restore command refuses to write to nonempty volumes.
- **Use the bundled images.** Skip the steps for building images, pulling images, or changing base images in the source deployment guide. **Never run `docker compose down --volumes` on an instance you want to keep.** It deletes the data volumes.

After startup, verify sign-in, project permissions, a download of an actual file revision, and collaborative document synchronization. Only then direct the team to the new instance.
