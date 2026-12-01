#!/bin/sh
# ASP.NET Core: builds the application with warnings as errors, lists vulnerable packages and runs the tests.
set -e
docker run --rm -v controller2api-nuget:/root/.nuget -v "$1:/app" -w /app mcr.microsoft.com/dotnet/sdk:10.0 sh -ec '
  project=$(ls src/*/*.csproj | head -1)
  dotnet build -warnaserror "$project"
  if dotnet list "$project" package --vulnerable --include-transitive | grep -q "has the following vulnerable packages"; then exit 1; fi
  dotnet test tests/Http.Tests
'
