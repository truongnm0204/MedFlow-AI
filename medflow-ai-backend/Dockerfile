# syntax=docker/dockerfile:1

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

# Restore first with only project files so dependency layers cache across source changes.
COPY src/MedFlow.Domain/MedFlow.Domain.csproj src/MedFlow.Domain/
COPY src/MedFlow.Application/MedFlow.Application.csproj src/MedFlow.Application/
COPY src/MedFlow.Infrastructure/MedFlow.Infrastructure.csproj src/MedFlow.Infrastructure/
COPY src/MedFlow.API/MedFlow.API.csproj src/MedFlow.API/
RUN dotnet restore src/MedFlow.API/MedFlow.API.csproj

COPY src/ src/
RUN dotnet publish src/MedFlow.API/MedFlow.API.csproj \
        -c Release \
        -o /app/publish \
        --no-restore \
        /p:UseAppHost=false

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS runtime
ENV ASPNETCORE_ENVIRONMENT=Production \
    ASPNETCORE_URLS=http://+:5000 \
    DOTNET_EnableDiagnostics=0
WORKDIR /app

# curl is only for the Compose healthcheck against /health.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=build --chown=$APP_UID:$APP_UID /app/publish ./

EXPOSE 5000
USER $APP_UID

ENTRYPOINT ["dotnet", "MedFlow.API.dll"]
