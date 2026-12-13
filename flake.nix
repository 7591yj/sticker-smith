{
  description = "Sticker Smith development environment";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs =
    {
      self,
      nixpkgs,
      flake-utils,
    }:
    flake-utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = import nixpkgs {
          inherit system;
        };

        electronLibs = pkgs.lib.optionals pkgs.stdenv.isLinux (
          with pkgs;
          [
            gtk3
            nss
            nspr
            alsa-lib
            libdrm
            mesa
            xorg.libX11
            xorg.libXcursor
            xorg.libXrandr
            xorg.libXi
            xorg.libXtst
            libxkbcommon
            at-spi2-atk
            at-spi2-core
            cups
            glib
            pango
            cairo
            libxcrypt-legacy
          ]
        );

        devTools =
          with pkgs;
          [
            (lib.hiPrio nodejs_24)
            pnpm
            prettier

            python312
            poetry
            python312Packages.pip

            # Keep Intel Mac support on this nixpkgs pin. FFmpeg 9 includes the
            # hardcoded tables fix and removed the CELT and shaderc flags.
            (
              (ffmpeg.override {
                version = "9.0.2";
                hash = "sha256-/c6cVfMSF6JJxCuJs58bxBlmBXDJ+jbnC4pELB97Qb0=";
              }).overrideAttrs
                (old: {
                  patches = builtins.filter (p: (p.name or "") != "unbreak-hardcoded-tables.patch") old.patches;
                  configureFlags = builtins.filter (
                    f: !(lib.hasSuffix "libcelt" f || lib.hasSuffix "libshaderc" f)
                  ) old.configureFlags;
                })
            )
            pkg-config
            gcc
            gnumake
          ]
          ++ lib.optionals (system == "x86_64-linux") [
            steam-run-free
          ];
      in
      {
        devShells.default = pkgs.mkShell {
          packages = devTools ++ electronLibs;

          PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
          PYTHONPATH = "./tg-webm-converter/src";
          STICKER_SMITH_PYTHONPATH = "./tg-webm-converter/src";

          shellHook = ''
            export PATH="${pkgs.lib.makeBinPath devTools}:$PATH"
            ${pkgs.lib.optionalString pkgs.stdenv.isLinux ''
              export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath electronLibs}:$LD_LIBRARY_PATH"
              export NIX_LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath electronLibs}:$NIX_LD_LIBRARY_PATH"
              export NIX_LD="${pkgs.stdenv.cc.bintools.dynamicLinker}"
            ''}

            echo "Sticker Smith shell"
            echo "node: $(node --version)"
            echo "pnpm: $(pnpm --version)"
            echo "prettier: $(prettier --version)"
            echo "steam-run: $(command -v steam-run)"
            echo "python: $(python --version)"
            echo "poetry: $(poetry --version)"
            echo "ffmpeg: $(ffmpeg -version | head -n1)"
          '';
        };
      }
    );
}
