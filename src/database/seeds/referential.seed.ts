import { DataSource } from "typeorm";
import { Seeder } from "typeorm-extension";
import { ensureSystemReferentials, migrateLegacyReferentialColumns } from "../../referentials/referential-bootstrap";

// Référentiels système (statuts, priorités, types) : définis dans referentials/referential-codes.const.ts.
// Le serveur fait la même chose à chaque démarrage ; ce seed sert pour une base préparée sans lancer le serveur.
export default class ReferentialSeed implements Seeder{

    async run(dataSource: DataSource){
        await ensureSystemReferentials(dataSource);
        await migrateLegacyReferentialColumns(dataSource);
    }
}
