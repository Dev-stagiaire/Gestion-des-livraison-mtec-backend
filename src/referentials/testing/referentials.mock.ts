import { BadRequestException } from '@nestjs/common';
import { SYSTEM_REFERENTIALS } from '../referential-codes.const';

// Tests unitaires : ids fixes des valeurs système, (rang du référentiel + 1) × 100 + rang de la valeur + 1
// (ex. 1re valeur du 1er référentiel = 101). En base, les ids sont attribués par PostgreSQL.
export const refId = (referentialCode: string, valueCode: string): number => {
  const referentialIndex = SYSTEM_REFERENTIALS.findIndex((referential) => referential.code === referentialCode);
  const valueIndex = SYSTEM_REFERENTIALS[referentialIndex]?.values.findIndex((value) => value.code === valueCode) ?? -1;
  if (referentialIndex < 0 || valueIndex < 0) throw new Error(`Unknown referential value ${referentialCode}:${valueCode}`);
  return (referentialIndex + 1) * 100 + valueIndex + 1;
};

const valuesOf = (referentialCode: string) => {
  const referential = SYSTEM_REFERENTIALS.find((item) => item.code === referentialCode);
  return (referential?.values ?? []).map((value) => ({ id: refId(referentialCode, value.code), code: value.code, name: value.name }));
};

/** ReferentialsService simulé : valeurs système uniquement. */
export const referentialsServiceMock = () => ({
  getValueId: jest.fn(async (referentialCode: string, valueCode: string) => refId(referentialCode, valueCode)),
  getValueIds: jest.fn(async (referentialCode: string, valueCodes: readonly string[]) => valueCodes.map((code) => refId(referentialCode, code))),
  findValuesByCode: jest.fn(async (referentialCode: string) => {
    const data = valuesOf(referentialCode);
    return { data, count: data.length };
  }),
  assertValue: jest.fn(async (referentialCode: string, id: number | null | undefined, field: string) => {
    if (id === undefined || id === null) return;
    if (!valuesOf(referentialCode).some((value) => value.id === id)) {
      throw new BadRequestException(`${field} doit être une valeur du référentiel ${referentialCode}`);
    }
  }),
});
