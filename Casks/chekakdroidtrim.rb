cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "1.6.0"
  sha256 arm:   "aa14b70b30a0aa5fc6abbeac3e6909d20c6956b57f8a6e2dc9684555c4938a8d",
         intel: "48c8afc50ae5e8e4e988c3d47dcdaa6c4de8a0b1799df810e54ed8419c45ba06"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
