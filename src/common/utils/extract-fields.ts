export function extractFields(
    data: Record<string, unknown>,
    fields: string[],
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};

    // 1. Chercher d'abord dans les propriétés directes
    for (const field of fields) {

        if (Object.prototype.hasOwnProperty.call(data, field)) {
            result[field] = data[field];
        }
    }

    // 2. Chercher les champs non trouvés dans les objets imbriqués
    for (const field of fields) {
      if (field in result) continue;

      let found = false;

      for (const value of Object.values(data)) {
        if (value === null || typeof value !== 'object' || Array.isArray(value)) {
          continue;
        }

        if (Object.prototype.hasOwnProperty.call(value, field)) {
          result[field] = (value as Record<string, unknown>)[field];
          found = true;
          break;
        }
        else{
            extractFields(value as Record<string, unknown>, fields);
        }
      }

      if (!found) {
        result[field] = 'notfound';
      }
    }

    return result;
  }