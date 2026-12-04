import { IsIn, IsNotEmpty, IsString } from "class-validator";
import { REFERENTIAL_KINDS, type ReferentialKind } from "../entities/referential.entity";

export class CreateReferentialDto {

    @IsIn(REFERENTIAL_KINDS)
    kind: ReferentialKind;

    // Mis en majuscules, espaces remplacés par « _ » (ex. « vehicle type » → VEHICLE_TYPE)
    @IsString()
    @IsNotEmpty()
    code: string;

    @IsString()
    @IsNotEmpty()
    name: string;
}
