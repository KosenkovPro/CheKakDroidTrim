cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.0.0"
  sha256 arm:   "8f98ab248605aa47362da9920d73deae41f03d08be0ec8e481693df6fddfe0b5",
         intel: "a53587ece15126ef01bc04feed391c76faa5f222b9caab46e5075336d60cbef7"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
