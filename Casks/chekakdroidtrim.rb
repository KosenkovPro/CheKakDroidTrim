cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "1.4.0"
  sha256 arm:   "fd2d04344a982f2f013e4533d37d88950e844bedd969b60c1cc827a448db9faa",
         intel: "2518d9effc784b18eb8da1460722e4538440a0544125c178c9250c08a8a0f561"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
