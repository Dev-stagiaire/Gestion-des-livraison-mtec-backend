import { join } from "path";

export function getFile(fileName: string){
    const fullPath = join(process.cwd(), 'uploads', 'incidents', fileName);
    return fullPath;
}