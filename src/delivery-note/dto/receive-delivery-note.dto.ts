import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsInt, Min } from "class-validator";

// Bons reçus par l'utilisateur connecté (receivedBy et receivedAt sont fixés par le serveur)
export class ReceiveDeliveryDto{

    @IsArray()
    @ArrayNotEmpty()
    @ArrayMaxSize(500)
    @ArrayUnique()
    @Type(() => Number)
    @IsInt({ each: true })
    @Min(1, { each: true })
    deliveryNoteIds: number[];
}
