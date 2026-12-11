https://docs.nestjs.com/techniques/database

## main.ts no point d entree 

# Un Module est un conteneur logique qui regroupe toutes les classes d'une même fonctionnalité et indique à Nest comment elles sont reliées.C'est exactement le même rôle qu'un package bien organisé en Java, sauf que Nest utilise explicitement un @Module pour déclarer les dépendances entre ces groupes.

# Le décorateur dit "quoi". Le Guard, l'Interceptor ou le framework décide "comment".le rôle du décorateur est uniquement d'ajouter des métadonnées, tandis que le Guard les lit et applique la logique correspondante

# Un DTO est une classe qui définit la forme des données échangées via HTTP (entrantes ou sortantes).


## https://docs.nestjs.com/first-steps
- nest g module auth
- nest g controller auth
- nest g service auth
- nest g module users
- nest g service users

- npm run start:dev

## creer une ressource ( [module] + [entities] + [dto])
- nest g res ressource_name

## REMARQUE
[] Izay zavatra ampiasaina anaty module iray dia verifiena hoe efa importer ao anatin'ilay module mapisa ve ..ex: services (providers), dependences, ...

## GUARD
Ao anaty app.module.ts => lasa appliquer amn routes rehetra io guard io !!!!
providers: [
  {
    provide: APP_GUARD,
    useClass: AuthGuard,
  },
]

## Postgres CLI
- brew services start postgresql@18
- psql -U postgres
- \l
-  \c glivraison
[en cas d erreur : Unable to connect to the database]
=> - brew services stop postgresql@18
   - pg_ctl -D /usr/local/var/postgresql@18 stop
   - pg_ctl -D /usr/local/var/postgresql@18 status
   - kill -9 pid ( raha misy mi-run)
   - brew services start postgresql@18

## Docker [chartdb]
- open -a Docker 
- docker desktop restart
- docker images                 # voir les images
- docker ps -a                  # voir les conteneurs

- docker run -d --name chartdb -p 8080:80 ghcr.io/chartdb/chartdb:latest  # créer + démarrer
- conteneur : chartdb
- docker start chartdb          # démarrer
=> [http://localhost:8080/]
- docker stop chartdb           # arrêter
- docker restart chartdb        # redémarrer

- docker rm chartdb             # supprimer le conteneur
- docker rmi ghcr.io/chartdb/chartdb:latest  # supprimer l’image

## pour tester les api directement dans vsc
- install [plugin] vsc Rest client
- creer un fichier requests.http 

## install class dependency ?
[class-transformer]
- npm i --save class-validator class-transformer
[mailer]
- npm i --save-dev @types/nodemailer   
- npm i --save @nestjs-modules/mailer nodemailer
mampiasa [HandlebarsAdapter] mila config -> nest-cli.json & app.module -> MailerModule => dir: join(__dirname, "common/mail/templates"),
in nest-cli : 
      "assets": [{
            "include": "common/mail/templates/*",
            "watchAssets": true
            }],


[ORM]
- npm install @nestjs/typeorm typeorm pg
[JWT]
- npm install --save @nestjs/jwt 
- verifier JWT => npm list @nestjs/jwt
[CONFIG]
- npm i --save @nestjs/config => creer .env file
[AXIOS]
- npm i --save @nestjs/axios axios
- npm i axios 

[TIMEZONE]
- npm install luxon
- npm install -D @types/luxon

[MULTER]
- npm install -D @types/multer
- [#] Multer est la bibliothèque qui lit les fichiers envoyés en multipart/form-data.
- [#] Le callback sert à indiquer à Multer le résultat de l'opération : soit continuer avec succès, soit signaler une erreur.

## Synchrone
Commander
   ↓
Attendre 5 minutes
   ↓
Recevoir café

## Asynchrone 
Commander café
      ↓
On te donne un ticket
      ↓
Tu fais autre chose
      ↓
On t'appelle quand c'est prêt

=> rehefa misy operation qui prend du temps dia async ny fonction

### [Promise.all]

## Design = Typo , Color, Logo
- fontswipe
- colorgen
- faviconmaker

## Configuration SMTP GMAIL
- google account -> gerer mon compte -> securité -> activer la [Validation en deux étapes] -> ... -> data & privacy -> Mots de passe des applications ->


## Seeders
- npm uninstall typeorm
- npm install typeorm@0.3.25
- npm install typeorm-extension
{
  "scripts": {
    "seed": "typeorm-extension seed:run -d dist/database/data-source.js"
  }
}
- npm run seed

## GIT
- git config --global user.name
- git config --global user.email
- git config --global --list 
- brew install gh
- gh auth login
[Tu peux supprimer les credentials GitHub enregistrés :]
- printf "protocol=https\nhost=github.com\n\n" | git credential-osxkeychain erase
[puis]
- gh auth setup-git
- gh auth status
- git config --global --get credential.helpers
- git remote -v
## Probleme de permission 
- ls -ld ~/.config
[si le root est proprietaire]
- sudo chown -R "$(whoami)":staff ~/.config



### REACT LEAFLET
- npm install leaflet react-leaflet
- npm install -D @types/leaflet
- import 'leaflet/dist/leaflet.css' in main.tsx

### OSRM SERVEUR DE ROUTAGE
- [prerequis] : Docker [docker --version, docker compose version]
- Telecharger les données OpenStreetMap de Madagascar (Données cartographiques format .osm.pbf) pour OSRM
- mkdir osrm-data | cd osrm-data => curl -L -o madagascar-latest.osm.pbf https://download.geofabrik.de/africa/madagascar-latest.osm.pbf
- docker run --rm -t -v "$(pwd):/data" osrm/osrm-backend \
  osrm-extract -p /opt/car.lua /data/madagascar-latest.osm.pbf

=> transformer les données OpenStreetMap brutes en données compréhensibles par OSRM.

### =>
  docker run → crée et lance temporairement un conteneur Docker.
  --rm → supprime le conteneur une fois terminé. Les fichiers générés restent, car ils sont dans ton dossier partagé.
  -t → permet d'avoir l'affichage du traitement dans le terminal.
  -v "$(pwd):/data" → partage ton dossier actuel osrm-data avec le conteneur sous /data.
  osrm/osrm-backend → l'image Docker contenant OSRM.
  osrm-extract → commande OSRM qui analyse le fichier OSM.
  -p /opt/car.lua → indique à OSRM d'utiliser le profil voiture.
  /data/madagascar-latest.osm.pbf → le fichier Madagascar que tu viens de télécharger.

- docker run --rm -t -v "$(pwd):/data" osrm/osrm-backend osrm-partition /data/madagascar-latest.osrm

=> osrm-partition va découper le réseau routier en plusieurs zones/partitions. (reseau organisé en partitions)

### => 
  ...
  osrm-partition → partitionne les données

- docker run --rm -t -v "$(pwd):/data" osrm/osrm-backend osrm-customize /data/madagascar-latest.osrm

=> osrm-customize calcule/prépare les coûts de déplacement sur les partitions créées précédemment.

### => 
  osrm-partition = organise le réseau.
  osrm-customize = prépare les calculs de routage sur ce réseau organisé.

- Dans osrm-data, exécute :
  - docker run --rm -t -p 5000:5000 -v "$(pwd):/data" osrm/osrm-backend osrm-routed --algorithm mld /data/madagascar-latest.osrm

Appel api OSRM ex: http://localhost:5000/route/v1/driving/47.5079,-18.8792;47.5250,-18.9100?overview=false

### => Documentation officielle OSRM — HTTP API
- https://project-osrm.org/docs/v26.4.0/http
- https://project-osrm.org/docs/v26.4.0/profiles


- docker run --rm -t -v "$(pwd):/data" osrm/osrm-backend \
  osrm-contract /data/madagascar-latest.osrm

- docker run --rm -t -p 5000:5000 \
  -v "$(pwd):/data" \
  osrm/osrm-backend \
  osrm-routed /data/madagascar-latest.osrm


[NESTBUG]
Le problème est que TypeScript ne charge pas les types Jest, donc describe, it et expect sont inconnus ; la solution est d’ajouter "types": ["node", "jest"] dans compilerOptions de tsconfig.json.

apina anio ao amn tsconfig: 
 "strict": false,
  "types": ["node", "jest"],

mampiasa npx satria bloquenle nvm le nest-cli => npx nest g res delivery-note




events => Sse 
presence => websocket 