# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Projet

Backend NestJS 11 + TypeORM (PostgreSQL) de gestion des livraisons : bons de livraison synchronisés depuis l'ERP EBP (SQL Server), missions/tournées, livraisons, chauffeurs, véhicules, clients, incidents, dashboard. Le code, les commentaires et les messages sont majoritairement en français : garder cette convention.

## Commandes

```bash
npm run start:dev            # serveur en watch (port PORT ou 3001)
npm run build                # nest build -> dist/
npm run lint                 # eslint --fix sur src/ et test/
npm run format               # prettier

npm test                                   # tests unitaires (src/**/*.spec.ts, BDD mockée)
npx jest src/mission/mission.service.spec.ts      # un seul fichier unitaire
npx jest -t "nom du test"                         # un seul test par nom

npm run test:e2e                                   # tests e2e (test/*.e2e-spec.ts), --runInBand
npx jest --config ./test/jest-e2e.json --runInBand test/scope.e2e-spec.ts   # un seul fichier e2e

npm run build && npm run seed   # le seed exécute dist/src/database/seeds/seed.js : builder d'abord
```

Les tests e2e utilisent une vraie base PostgreSQL : `DATABASE_TEST` doit être défini dans `.env` et différent de `DATABASE` (`test/setup-e2e-env.ts` refuse sinon). EBP et le SMTP sont mockés dans `test/e2e-app.ts` (`createApp()`, `loadRefs()`), et le cron de synchro EBP y est stoppé.

Des requêtes manuelles par module sont dans `Http/*.http` (et une collection Postman dans `postman/`).

## Architecture

**Bootstrap.** `src/main.ts` appelle `configureApp()` (`src/app.setup.ts`) avant `listen()` : CORS, body JSON 2 Mo (imports CSV), `ValidationPipe({ transform, whitelist })`, `AllExceptionsFilter` global. Les tests e2e réutilisent `configureApp()`, donc toute config globale va là, pas dans `main.ts`.

**Base de données.** `app.module.ts` : `synchronize: true` + `autoLoadEntities` : le schéma suit les entités, il n'y a pas de migrations. Les entités étendent `src/base.entity.ts` (id, timestamps, soft delete `deleted_at`, `createdBy`). `src/database/data.source.ts` est une DataSource séparée, utilisée uniquement par les seeds.

**Sécurité, trois niveaux :**
1. Guards globaux (`APP_GUARD`, dans cet ordre) : `AuthGuard` (JWT Bearer ; `@Public()` pour exclure une route ; rejette un jeton émis avant `password_changed_at`), `RolesGuard` (`@AuthorizedRoles('DRIVER')`), `PermissionsGuard` (`@RequiredPermission(PERM.X)`).
2. Les noms de permission sont dans `src/auth/constants/permissions.ts` (`PERM`) et doivent exister dans `src/database/seeds/permission.seed.ts`.
3. Visibilité des données : `ScopeService.getScope(userId)` (`src/auth/access/`) renvoie `all | driver | customer` selon que le compte est lié à une fiche chauffeur ou client. Les services filtrent leurs requêtes avec ce scope. Le `userId` vient toujours de `@CurrentUser().sub` (jeton), jamais du body ni de l'URL.

**Référentiels.** Les statuts, priorités et types (livraison, bon, mission, chauffeur, véhicule, incident, document) sont des lignes `referential_values`, pas des enums. Ils sont définis dans `src/referentials/referential-codes.const.ts` (`SYSTEM_REFERENTIALS`) et créés au démarrage par `ReferentialBootstrapService` (et par le seed). Le code s'y réfère **par code** (`REFERENTIAL.*`, `*_STATUS_CODE.*`) via `ReferentialsService`, jamais par id en dur. En tests unitaires : `src/referentials/testing/referentials.mock.ts` (`refId`, `referentialsServiceMock`) ; en e2e : `loadRefs(app)`.

**Synchro EBP.** `DeliveryNoteService.sync()` est un `@Cron('*/2 * * * *')` qui lit `SaleDocument`/`SaleDocumentLine` dans EBP (SQL Server) via `EbpService` (`src/ebp/ebp/`), de façon incrémentale sur `ebpUpdatedAt`. Les paramètres de connexion EBP (`EBP_HOST`, etc.) sont lus dans la table `configuration` (`CommonService.getConfig`), pas dans `.env`. Le fuseau horaire de l'app est aussi en base (`APP_TIMEZONE`, via `TimezoneService`, `Indian/Antananarivo` par défaut) : les filtres par date convertissent les jours en bornes UTC avec ce fuseau.

**Dashboard.** Les statistiques reposent sur des vues SQL (`vw_delivery_dashboard`, `vw_vehicle_dashboard`, `vw_incident_dashboard`) définies dans `vueSql.sql` à la racine. Elles sont recréées (`CREATE OR REPLACE VIEW`) au démarrage et par le seed, lues depuis `process.cwd()`. Il faut donc lancer l'app depuis la racine du projet.

**Imports CSV.** `src/common/utils/import-csv.ts` : `importCsv()` (parse + contrôle de l'en-tête, max 1000 lignes) puis `saveCsvRows()` (validation par DTO de ligne, erreurs remontées par numéro de ligne sans bloquer les autres). Ils sont utilisés par les imports clients, chauffeurs et véhicules (`dto/import-*-csv.dto.ts`).

**Utilitaires partagés.** `src/generic/generic.service.ts` (`Generic` : hash bcrypt, OTP, `genericSearch` paginé) et `src/common/` (décorateurs, pagination, mail Handlebars avec templates dans `common/mail/templates`, PDF, haversine/géolocalisation).

## Tests unitaires

Les specs instancient le service avec `Test.createTestingModule` et des repositories mockés (`getRepositoryToken(Entity)`). Les objets sont construits avec des helpers `build*()` locaux (`Object.assign(new Entity(), {...})`). Pour un service qui dépend du scope ou des référentiels, mocker `ScopeService` et utiliser `referentialsServiceMock`.
