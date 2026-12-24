cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "1.6.1"
  sha256 arm:   "19a682bd7afa6dadbc0c3673c2691302bfd7ead476c96a084591bbf0d0791f35",
         intel: "86d8252dcd7f0b50d0b1134080977bff86eebe367757abcdcfdf2249bbf74c5d"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
