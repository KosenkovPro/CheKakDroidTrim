cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "3.0.0"
  sha256 arm:   "94154caa06c2fab08cf6a157d1afc583afc7076908f96c1dcd56e51be7a2c3bd",
         intel: "9f8c548b7acfcd0c04ce4d913de617e80a76eaa1b464b6c85d57b4df2e39c7d9"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
