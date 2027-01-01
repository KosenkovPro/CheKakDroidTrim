cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.8.0"
  sha256 arm:   "ea0c0ab627a209e3e2153ff2ed91e560ffdba67ff44d735fd11454e5ca2ddcfb",
         intel: "957734ab6e81cde88b5ae740756661db01270b62bae704d50e36baaabe8ab1f8"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
