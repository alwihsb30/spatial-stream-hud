{
  description = "AEGIS MK-85 spatial HUD & native 2-hand MediaPipe daemon dev environment";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      supportedSystems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f:
        nixpkgs.lib.genAttrs supportedSystems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forAllSystems (pkgs:
        let
          python = pkgs.python313;
          runtimeLibs = pkgs.lib.optionals pkgs.stdenv.hostPlatform.isLinux [
            pkgs.stdenv.cc.cc.lib # libstdc++.so.6 & libgcc_s.so.1 for numpy/cv2/mediapipe wheels
            pkgs.zlib             # libz.so.1
            pkgs.glib             # libglib-2.0.so.0 & libgthread-2.0.so.0
            pkgs.libglvnd         # libGL.so.1 / libEGL.so.1
            pkgs.libxcb           # libxcb.so.1 (OpenCV / MediaPipe wheel deps)
            pkgs.libx11           # libX11.so.6
            pkgs.libxext          # libXext.so.6
            pkgs.libsm            # libSM.so.6
            pkgs.libice           # libICE.so.6
          ];
          runtimeLibPath = pkgs.lib.makeLibraryPath runtimeLibs;
        in
        {
          default = pkgs.mkShell {
            packages = [
              pkgs.nodejs
              pkgs.uv
              python
            ];

            env = {
              UV_PYTHON = "${python}/bin/python3";
              UV_PYTHON_PREFERENCE = "only-system";
              UV_PYTHON_DOWNLOADS = "never";
            };

            shellHook = pkgs.lib.optionalString pkgs.stdenv.hostPlatform.isLinux ''
              export LD_LIBRARY_PATH="${runtimeLibPath}''${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
            '';
          };
        });
    };
}
