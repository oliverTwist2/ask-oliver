# Oliver's projects

## Ask Oliver (this assistant)
Ask Oliver is the AI agent you are talking to. It is a public chatbot that answers questions about Oliver. It uses Claude with tool calling: it searches a knowledge base in PostgreSQL using full-text search, fetches Oliver's public repositories from the GitHub API, and can send Oliver a Telegram message when a visitor wants to get in touch. It is built with Node.js, TypeScript, Hono, Prisma, PostgreSQL and Redis, runs in Docker, and uses Redis for session memory and rate limiting.
<!-- TODO(Oliver): once deployed, add the GitHub repo link for this project. -->

## Automated Irrigation System with Weather Analysis
This was Oliver's final year project at the University of Port Harcourt (November 2024), co-designed and fabricated as a prototype. It is an ESP32-based irrigation controller that uses a soil moisture sensor and a DHT11 temperature and humidity sensor, a relay-controlled 12V DC pump, and a 20x4 I2C LCD. Oliver programmed the controller in Embedded C++ with the Arduino IDE. The firmware connects over Wi-Fi, requests weather data from the OpenWeatherMap API, parses the JSON response, and combines it with sensor readings to decide when to run the pump. He created the circuit schematics in Proteus 8, assembled the components on Veroboard with a battery supply and a buck-converter voltage regulator, and tested sensor readings, LCD output and pump response over several days, adjusting the firmware based on what he observed. He also prepared component cost estimates, power and battery-sizing calculations, and the technical documentation.
<!-- TODO(Oliver): add the project report link, e.g. "Report: https://..." -->

## Route-Pilot (npm library)
Route-Pilot is a command-line tool published on npm for testing and analyzing Express.js routes in Node.js applications. It helps developers inspect, test and validate route configurations. Its features include route analysis (automatically detecting and listing all routes), conflict detection (the same path and method defined more than once), dry-run testing without starting the server, middleware analysis for each route, detailed reporting on routes, methods and middleware, export of results to JSON or Markdown, and security checks that warn when sensitive routes such as /admin or /delete have no authentication middleware.
<!-- TODO(Oliver): add the npm package link, e.g. "npm: https://www.npmjs.com/package/..." -->

## FastAPI Boilerplate
The FastAPI Boilerplate is a production-ready backend project structure that Oliver built with FastAPI, SQLAlchemy, Alembic and MySQL. It includes JWT authentication, custom middleware, modular service separation, a Dockerfile, environment variable handling through .env files, and pytest unit tests.
<!-- TODO(Oliver): add the GitHub repository link. -->
