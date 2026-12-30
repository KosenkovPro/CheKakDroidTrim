cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.2.0"
  sha256 arm:   "2ad9d268088d830b57d34407166d548d2a7f7474eb9a5a083108f111b5f92c7b",
         intel: "b3a271147e4c48fa919ffed10e8466aa7081aeb78bda289e8d0f9d6bf9ffac07"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
