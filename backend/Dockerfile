# Build context = repo root (needs ../database/migration)
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY database ./database
COPY backend/pom.xml ./backend/pom.xml
RUN cd backend && mvn -q -B dependency:go-offline
COPY backend ./backend
RUN cd backend && mvn -q -B -DskipTests package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /src/backend/target/rise-license-suite.jar app.jar
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "app.jar"]
