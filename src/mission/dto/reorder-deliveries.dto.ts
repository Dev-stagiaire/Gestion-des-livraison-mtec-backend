import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsInt, Min } from "class-validator";

// Corps de PATCH /mission/:id/deliveries/order : toutes les livraisons de la mission, dans le nouvel ordre de passage
export class ReorderDeliveriesDto {

    @IsArray()
    @ArrayNotEmpty()
    @ArrayMaxSize(200)
    @ArrayUnique()
    @Type(() => Number)
    @IsInt({ each: true })
    @Min(1, { each: true })
    deliveryIds: number[];
}
