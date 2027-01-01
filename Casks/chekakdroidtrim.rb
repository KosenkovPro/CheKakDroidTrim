cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.9.0"
  sha256 arm:   "f5b19211ab2b2a6383e40fb7288912cf2030e497fb2661e6f8774e118728de03",
         intel: "c9411440129ae31d04341fb27b4fb1c23894b5802a6ea6a1b3d1aa0e2be94de8"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
