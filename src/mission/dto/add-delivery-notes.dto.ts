import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsInt, Min } from "class-validator";

// Corps de POST /mission/:id/delivery-notes : bons de livraison sélectionnés, dans l'ordre de sélection
export class AddDeliveryNotesDto {

    @IsArray()
    @ArrayNotEmpty()
    @ArrayMaxSize(200)
    @ArrayUnique()
    @Type(() => Number)
    @IsInt({ each: true })
    @Min(1, { each: true })
    deliveryNoteIds: number[];
}
