export interface FileAnalysisResult {
    fileType: 'stl' | '3mf' | 'gcode' | 'gx' | 'unknown';
    isSliced: boolean;
    printerInfo?: PrinterInfo[];
    layerCount?: number;
    filamentInfo?: FilamentInfo;
}
export interface FilamentInfo {
    isMultiColor: boolean;
    filamentCount: number;
    colors?: string[];
    types?: string[];
}
export interface PrinterInfo {
    name: string;
    brand: string;
    model?: string;
    nozzleDiameter?: number;
    buildVolume?: {
        x: number;
        y: number;
        z: number;
    };
}
export interface SlicerInfo {
    name: string;
    version?: string;
    settings?: {
        [key: string]: any;
    };
}
export interface DetailedFileAnalysis extends FileAnalysisResult {
    fileSize: number;
    slicerInfo?: SlicerInfo;
}
export declare class FileAnalyzer {
    /**
     * Analyze a 3D printing file
     * @param file - File to analyze
     * @returns Promise<FileAnalysisResult>
     */
    analyzeFile(file: File): Promise<FileAnalysisResult>;
    /**
     * Analyze a 3D printing file with detailed information
     * @param file - File to analyze
     * @returns Promise<DetailedFileAnalysis>
     */
    analyzeFileDetailed(file: File): Promise<DetailedFileAnalysis>;
    /**
     * Validate if file content is actually G-code
     * @param file - File to validate
     * @returns Promise<boolean>
     */
    isValidGcodeContent(file: File): Promise<boolean>;
    /**
     * Validate if file is a valid 3MF
     * @param file - File to validate
     * @returns Promise<boolean>
     */
    isValid3mf(file: File): Promise<boolean>;
    private performFileAnalysis;
    private performDetailedFileAnalysis;
    private detectFileType;
    private is3mfSliced;
    private extractPrinterInfo;
    private extractFilamentInfo;
    private parseFilamentInfoFromGcode;
    private parseFilamentInfoFromProjectSettings;
    private extractGcodePrinterInfo;
    private parsePrinterName;
    private extract3mfSlicerInfo;
    private extractGcodeSlicerInfo;
    private extractGxSlicerInfo;
    private extractGcodeLayerCount;
    private extract3mfLayerCount;
    private extractGxLayerCount;
    private parseLayerMarkers;
    private extractGxPrinterInfo;
}
export declare function analyzeFile(file: File): Promise<FileAnalysisResult>;
export declare function analyzeFileDetailed(file: File): Promise<DetailedFileAnalysis>;
