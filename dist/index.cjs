'use strict';

var JSZip = require('jszip');

class FileAnalyzer {
    /**
     * Analyze a 3D printing file
     * @param file - File to analyze
     * @returns Promise<FileAnalysisResult>
     */
    async analyzeFile(file) {
        return this.performFileAnalysis(file);
    }
    /**
     * Analyze a 3D printing file with detailed information
     * @param file - File to analyze
     * @returns Promise<DetailedFileAnalysis>
     */
    async analyzeFileDetailed(file) {
        return this.performDetailedFileAnalysis(file);
    }
    /**
     * Validate if file content is actually G-code
     * @param file - File to validate
     * @returns Promise<boolean>
     */
    async isValidGcodeContent(file) {
        try {
            const text = await file.text();
            const lines = text.split('\n').slice(0, 100);
            let gcodeCommandCount = 0;
            let validLineCount = 0;
            for (const line of lines) {
                const trimmedLine = line.trim();
                if (trimmedLine.length === 0)
                    continue;
                validLineCount++;
                if (/^[GM]\d+/i.test(trimmedLine) || trimmedLine.startsWith(';')) {
                    gcodeCommandCount++;
                }
            }
            if (validLineCount < 10)
                return false;
            return gcodeCommandCount / validLineCount >= 0.5;
        }
        catch (error) {
            console.error('Error validating G-code content:', error);
            return false;
        }
    }
    /**
     * Validate if file is a valid 3MF
     * @param file - File to validate
     * @returns Promise<boolean>
     */
    async isValid3mf(file) {
        try {
            const zip = await JSZip.loadAsync(file);
            const required3mfFiles = ['3D/3dmodel.model', '_rels/.rels', '[Content_Types].xml'];
            for (const requiredFile of required3mfFiles) {
                if (!zip.file(requiredFile))
                    return false;
            }
            const modelFile = zip.file('3D/3dmodel.model');
            if (modelFile) {
                const modelContent = await modelFile.async('string');
                if (modelContent && modelContent.length > 100)
                    return true;
            }
            return false;
        }
        catch (error) {
            return false;
        }
    }
    async performFileAnalysis(file) {
        const fileType = this.detectFileType(file);
        if (fileType === '3mf') {
            const isSliced = await this.is3mfSliced(file);
            const printerInfo = isSliced ? await this.extractPrinterInfo(file) : undefined;
            const layerCount = isSliced ? await this.extract3mfLayerCount(file) : undefined;
            const filamentInfo = isSliced ? await this.extractFilamentInfo(file) : undefined;
            return { fileType, isSliced, printerInfo, layerCount, filamentInfo };
        }
        if (fileType === 'gcode') {
            const printerInfo = await this.extractGcodePrinterInfo(file);
            const layerCount = await this.extractGcodeLayerCount(file);
            const gcodeText = await file.text();
            const filamentInfo = this.parseFilamentInfoFromGcode(gcodeText);
            return { fileType, isSliced: true, printerInfo, layerCount, filamentInfo };
        }
        if (fileType === 'gx') {
            const printerInfo = await this.extractGxPrinterInfo(file);
            const layerCount = await this.extractGxLayerCount(file);
            return { fileType, isSliced: true, printerInfo, layerCount };
        }
        return { fileType, isSliced: false };
    }
    async performDetailedFileAnalysis(file) {
        const basicAnalysis = await this.performFileAnalysis(file);
        const detailedAnalysis = { ...basicAnalysis, fileSize: file.size };
        if (basicAnalysis.fileType === '3mf' && basicAnalysis.isSliced) {
            detailedAnalysis.slicerInfo = await this.extract3mfSlicerInfo(file);
        }
        if (basicAnalysis.fileType === 'gcode') {
            detailedAnalysis.slicerInfo = await this.extractGcodeSlicerInfo(file);
        }
        if (basicAnalysis.fileType === 'gx') {
            detailedAnalysis.slicerInfo = await this.extractGxSlicerInfo(file);
        }
        return detailedAnalysis;
    }
    detectFileType(file) {
        const extension = file.name.toLowerCase().split('.').pop();
        switch (extension) {
            case 'stl': return 'stl';
            case '3mf': return '3mf';
            case 'gcode':
            case 'g': return 'gcode';
            case 'gx': return 'gx';
            default: return 'unknown';
        }
    }
    async is3mfSliced(file) {
        try {
            const zip = await JSZip.loadAsync(file);
            const fileNames = Object.keys(zip.files);
            return fileNames.some(name => {
                if (name.endsWith('/') || name.includes('__MACOSX') || name.includes('.DS_Store'))
                    return false;
                const fileName = name.split('/').pop() || '';
                const lowerFileName = fileName.toLowerCase();
                return lowerFileName.endsWith('.gcode') || lowerFileName === '.g' || lowerFileName.endsWith('.g');
            });
        }
        catch (error) {
            return false;
        }
    }
    async extractPrinterInfo(file) {
        try {
            const zip = await JSZip.loadAsync(file);
            const projectSettingsFile = zip.file('Metadata/project_settings.config');
            if (projectSettingsFile) {
                const content = await projectSettingsFile.async('string');
                const printerArrayMatch = content.match(/"print_compatible_printers":\s*\[(.*?)\]/s);
                if (printerArrayMatch) {
                    const printerNames = printerArrayMatch[1].match(/"([^"]+)"/g);
                    if (printerNames) {
                        const compatiblePrinters = [];
                        for (const printerName of printerNames) {
                            const cleanName = printerName.replace(/"/g, '');
                            const printerInfo = this.parsePrinterName(cleanName);
                            if (printerInfo)
                                compatiblePrinters.push(printerInfo);
                        }
                        return compatiblePrinters.length > 0 ? compatiblePrinters : undefined;
                    }
                }
            }
            return undefined;
        }
        catch (error) {
            return undefined;
        }
    }
    async extractFilamentInfo(file) {
        try {
            const zip = await JSZip.loadAsync(file);
            const gcodeFiles = Object.entries(zip.files).filter(([filename, file]) => {
                if (file.dir || filename.includes('__MACOSX') || filename.includes('.DS_Store'))
                    return false;
                const lowerFilename = filename.toLowerCase();
                return lowerFilename.endsWith('.gcode') || lowerFilename.endsWith('.g') || lowerFilename.endsWith('.gx');
            });
            if (gcodeFiles.length > 0) {
                const gcodeContent = await gcodeFiles[0][1].async('string');
                return this.parseFilamentInfoFromGcode(gcodeContent);
            }
            const projectSettingsFile = zip.file('Metadata/project_settings.config');
            if (projectSettingsFile) {
                const projectSettingsContent = await projectSettingsFile.async('string');
                return this.parseFilamentInfoFromProjectSettings(projectSettingsContent);
            }
            return undefined;
        }
        catch (error) {
            console.error('Error extracting filament info:', error);
            return undefined;
        }
    }
    parseFilamentInfoFromGcode(gcodeContent) {
        const lines = gcodeContent.split('\n').slice(0, 1000);
        const colors = [];
        const types = [];
        const colorSet = new Set();
        const typeSet = new Set();
        for (const line of lines) {
            const trimmedLine = line.trim();
            if (!trimmedLine.startsWith(';'))
                continue;
            const colorMatch = trimmedLine.match(/;\s*filament_colour\s*=\s*(.+)/i);
            if (colorMatch) {
                const colorArray = colorMatch[1].trim().split(/[;,]/).map(c => c.trim()).filter(c => c);
                for (const color of colorArray) {
                    if (color.startsWith('#') && color.length === 7 && !colorSet.has(color.toUpperCase())) {
                        colorSet.add(color.toUpperCase());
                        colors.push(color.toUpperCase());
                    }
                }
            }
            const typeMatch = trimmedLine.match(/;\s*filament_type\s*=\s*(.+)/i);
            if (typeMatch) {
                const typeArray = typeMatch[1].trim().split(/[;,]/).map(t => t.trim()).filter(t => t);
                for (const type of typeArray) {
                    if (type && !typeSet.has(type.toUpperCase())) {
                        typeSet.add(type.toUpperCase());
                        types.push(type);
                    }
                }
            }
        }
        if (colors.length > 0 || types.length > 0) {
            const filamentCount = Math.max(colors.length, types.length, 1);
            return {
                isMultiColor: filamentCount > 1,
                filamentCount,
                colors: colors.length > 0 ? colors : undefined,
                types: types.length > 0 ? types : undefined
            };
        }
        return undefined;
    }
    parseFilamentInfoFromProjectSettings(content) {
        try {
            const colors = [];
            const types = [];
            const colorMatch = content.match(/"filament_colour":\s*\[(.*?)\]/s);
            if (colorMatch) {
                const colorArray = colorMatch[1].match(/"([^"]+)"/g);
                if (colorArray) {
                    for (const colorStr of colorArray) {
                        const color = colorStr.replace(/"/g, '').trim();
                        if (color.startsWith('#') && color.length === 7) {
                            colors.push(color.toUpperCase());
                        }
                    }
                }
            }
            const typeMatch = content.match(/"filament_type":\s*\[(.*?)\]/s);
            if (typeMatch) {
                const typeArray = typeMatch[1].match(/"([^"]+)"/g);
                if (typeArray) {
                    for (const typeStr of typeArray) {
                        const type = typeStr.replace(/"/g, '').trim();
                        if (type)
                            types.push(type);
                    }
                }
            }
            if (colors.length > 0 || types.length > 0) {
                const filamentCount = Math.max(colors.length, types.length, 1);
                return {
                    isMultiColor: filamentCount > 1,
                    filamentCount,
                    colors: colors.length > 0 ? colors : undefined,
                    types: types.length > 0 ? types : undefined
                };
            }
            return undefined;
        }
        catch (error) {
            console.error('Error parsing project settings:', error);
            return undefined;
        }
    }
    async extractGcodePrinterInfo(file) {
        try {
            const text = await file.text();
            const lines = text.split('\n').slice(0, 500);
            const foundPrinters = [];
            const printerNames = new Set();
            for (const line of lines) {
                const trimmedLine = line.trim();
                if (!trimmedLine.startsWith(';'))
                    continue;
                const patterns = [
                    /;\s*printer[_\s]?model[:\s=]+([^\n\r;]+)/i,
                    /;\s*printer[:\s=]+([^\n\r;]+)/i,
                    /;\s*printer_settings_id[:\s=]+([^\n\r;]+)/i,
                    /;\s*machine[_\s]?(?:name|type)[:\s=]+([^\n\r;]+)/i
                ];
                for (const pattern of patterns) {
                    const match = trimmedLine.match(pattern);
                    if (match) {
                        const printerName = match[1].trim();
                        if (printerName && !printerNames.has(printerName)) {
                            const printerInfo = this.parsePrinterName(printerName);
                            if (printerInfo) {
                                foundPrinters.push(printerInfo);
                                printerNames.add(printerName);
                            }
                        }
                        break;
                    }
                }
            }
            return foundPrinters.length > 0 ? foundPrinters : undefined;
        }
        catch (error) {
            console.error('Error extracting G-code printer info:', error);
            return undefined;
        }
    }
    parsePrinterName(name) {
        const lowerName = name.toLowerCase();
        // Bambu Lab
        if (lowerName.includes('bambu') || lowerName.includes('x1') || lowerName.includes('p1') || lowerName.includes('a1')) {
            if (lowerName.includes('x1') && lowerName.includes('carbon'))
                return { name: 'X1 Carbon', brand: 'Bambu Lab' };
            if (lowerName.includes('x1e'))
                return { name: 'X1E', brand: 'Bambu Lab' };
            if (lowerName.includes('x1'))
                return { name: 'X1', brand: 'Bambu Lab' };
            if (lowerName.includes('a1') && lowerName.includes('mini'))
                return { name: 'A1 mini', brand: 'Bambu Lab' };
            if (lowerName.includes('a1'))
                return { name: 'A1', brand: 'Bambu Lab' };
            if (lowerName.includes('p1p'))
                return { name: 'P1P', brand: 'Bambu Lab' };
            if (lowerName.includes('p1s'))
                return { name: 'P1S', brand: 'Bambu Lab' };
            return { name: name, brand: 'Bambu Lab' };
        }
        // Prusa
        if (lowerName.includes('prusa')) {
            if (lowerName.includes('mk4'))
                return { name: 'MK4', brand: 'Prusa Research' };
            if (lowerName.includes('mk3s'))
                return { name: 'i3 MK3S+', brand: 'Prusa Research' };
            if (lowerName.includes('mk3'))
                return { name: 'i3 MK3', brand: 'Prusa Research' };
            if (lowerName.includes('mini'))
                return { name: 'MINI', brand: 'Prusa Research' };
            if (lowerName.includes('xl'))
                return { name: 'XL', brand: 'Prusa Research' };
            return { name: name, brand: 'Prusa Research' };
        }
        // Creality
        if (lowerName.includes('ender') || lowerName.includes('cr-') || lowerName.includes('k1')) {
            if (lowerName.includes('ender 3'))
                return { name: 'Ender 3', brand: 'Creality' };
            if (lowerName.includes('ender 5'))
                return { name: 'Ender 5', brand: 'Creality' };
            if (lowerName.includes('cr-10'))
                return { name: 'CR-10', brand: 'Creality' };
            if (lowerName.includes('k1'))
                return { name: 'K1', brand: 'Creality' };
            return { name: name, brand: 'Creality' };
        }
        return { name: name, brand: 'Generic' };
    }
    async extract3mfSlicerInfo(file) {
        try {
            const zip = await JSZip.loadAsync(file);
            let allContent = '';
            const relevantFiles = ['3D/3dmodel.model', '[Content_Types].xml'];
            const metadataFiles = Object.keys(zip.files).filter(name => name.startsWith('Metadata/') || name.includes('auxiliary') || name.includes('config'));
            for (const fileName of [...relevantFiles, ...metadataFiles]) {
                const file = zip.file(fileName);
                if (file) {
                    try {
                        const content = await file.async('string');
                        allContent += content + ' ';
                    }
                    catch (e) {
                        // Skip files that can't be read
                    }
                }
            }
            const slicerPatterns = [
                { pattern: /BambuStudio\s+([\d.]+)/i, name: 'Bambu Studio' },
                { pattern: /PrusaSlicer\s+([\d.]+)/i, name: 'PrusaSlicer' },
                { pattern: /OrcaSlicer\s+([\d.]+)/i, name: 'OrcaSlicer' },
                { pattern: /SuperSlicer\s+([\d.]+)/i, name: 'SuperSlicer' },
                { pattern: /Cura\s+([\d.]+)/i, name: 'Ultimaker Cura' },
                { pattern: /BambuStudio/i, name: 'Bambu Studio' },
                { pattern: /PrusaSlicer/i, name: 'PrusaSlicer' },
                { pattern: /OrcaSlicer/i, name: 'OrcaSlicer' },
                { pattern: /Cura/i, name: 'Ultimaker Cura' },
            ];
            for (const { pattern, name } of slicerPatterns) {
                const match = allContent.match(pattern);
                if (match) {
                    return {
                        name,
                        version: match[1] || undefined
                    };
                }
            }
            return undefined;
        }
        catch (error) {
            return undefined;
        }
    }
    async extractGcodeSlicerInfo(file) {
        try {
            const text = await file.text();
            const lines = text.split('\n').slice(0, 50);
            const slicerPatterns = [
                { pattern: /BambuStudio\s+([\d.]+)/i, name: 'Bambu Studio' },
                { pattern: /PrusaSlicer\s+([\d.]+)/i, name: 'PrusaSlicer' },
                { pattern: /OrcaSlicer\s+([\d.]+)/i, name: 'OrcaSlicer' },
                { pattern: /Cura.*?([\d.]+)/i, name: 'Ultimaker Cura' },
            ];
            for (const line of lines) {
                const trimmedLine = line.trim();
                for (const { pattern, name } of slicerPatterns) {
                    const match = trimmedLine.match(pattern);
                    if (match) {
                        return {
                            name,
                            version: match[1] || undefined
                        };
                    }
                }
            }
            return undefined;
        }
        catch (error) {
            return undefined;
        }
    }
    async extractGxSlicerInfo(file) {
        try {
            let textContent = await file.text();
            const lines = textContent.split('\n').slice(0, 100);
            for (const line of lines) {
                if (line.includes('FlashPrint')) {
                    const versionMatch = line.match(/FlashPrint\s+(?:version\s+)?([\d.]+)/i);
                    return {
                        name: 'FlashPrint',
                        version: versionMatch ? versionMatch[1] : undefined
                    };
                }
            }
            return { name: 'FlashPrint' };
        }
        catch (error) {
            return undefined;
        }
    }
    async extractGcodeLayerCount(file) {
        try {
            const text = await file.text();
            const lines = text.split('\n');
            const { layerChangeCount, maxLayerFound, metadataLayerCount } = this.parseLayerMarkers(lines);
            if (layerChangeCount > 0)
                return layerChangeCount;
            if (maxLayerFound >= 0)
                return maxLayerFound + 1;
            if (metadataLayerCount > 0)
                return metadataLayerCount;
            return undefined;
        }
        catch (error) {
            return undefined;
        }
    }
    async extract3mfLayerCount(file) {
        try {
            const zip = await JSZip.loadAsync(file);
            const gcodeFiles = Object.keys(zip.files).filter(name => name.toLowerCase().endsWith('.gcode') || name.toLowerCase().endsWith('.g'));
            for (const gcodeFileName of gcodeFiles) {
                const gcodeFile = zip.file(gcodeFileName);
                if (gcodeFile) {
                    const gcodeContent = await gcodeFile.async('string');
                    const lines = gcodeContent.split('\n');
                    const { layerChangeCount, maxLayerFound, metadataLayerCount } = this.parseLayerMarkers(lines);
                    if (layerChangeCount > 0)
                        return layerChangeCount;
                    if (maxLayerFound >= 0)
                        return maxLayerFound + 1;
                    if (metadataLayerCount > 0)
                        return metadataLayerCount;
                }
            }
            return undefined;
        }
        catch (error) {
            return undefined;
        }
    }
    async extractGxLayerCount(file) {
        try {
            const textContent = await file.text();
            const lines = textContent.split('\n').filter(line => line.trim().startsWith(';'));
            const { layerChangeCount, maxLayerFound, metadataLayerCount } = this.parseLayerMarkers(lines);
            if (metadataLayerCount > 0)
                return metadataLayerCount;
            if (layerChangeCount > 0)
                return layerChangeCount;
            if (maxLayerFound >= 0)
                return maxLayerFound + 1;
            return undefined;
        }
        catch (error) {
            return undefined;
        }
    }
    parseLayerMarkers(lines) {
        let layerChangeCount = 0;
        let maxLayerFound = -1;
        let metadataLayerCount = 0;
        for (const line of lines) {
            const trimmedLine = line.trim();
            if (!trimmedLine.startsWith(';'))
                continue;
            if (trimmedLine === ';LAYER_CHANGE') {
                layerChangeCount++;
                continue;
            }
            const curaLayerMatch = trimmedLine.match(/;LAYER:(\d+)/i);
            if (curaLayerMatch) {
                maxLayerFound = Math.max(maxLayerFound, parseInt(curaLayerMatch[1]));
                continue;
            }
            const layerCountMatch = trimmedLine.match(/;\s*(?:total\s*)?(?:layer\s*(?:count|number)|layers?)\s*[:=]?\s*(\d+)/i);
            if (layerCountMatch) {
                metadataLayerCount = parseInt(layerCountMatch[1]);
            }
        }
        return { layerChangeCount, maxLayerFound, metadataLayerCount };
    }
    async extractGxPrinterInfo(file) {
        try {
            const textContent = await file.text();
            const lines = textContent.split('\n').slice(0, 100);
            for (const line of lines) {
                const trimmedLine = line.trim();
                if (trimmedLine.startsWith(';') && (trimmedLine.includes('machine') || trimmedLine.includes('printer'))) {
                    const machineMatch = trimmedLine.match(/;\s*machine[:\s]+([^\n\r;]+)/i);
                    if (machineMatch) {
                        const machineName = machineMatch[1].trim();
                        return [{ name: machineName, brand: 'FlashForge' }];
                    }
                }
            }
            return [{ name: 'Adventurer Series', brand: 'FlashForge' }];
        }
        catch (error) {
            return undefined;
        }
    }
}
// Convenience functions
async function analyzeFile(file) {
    const analyzer = new FileAnalyzer();
    return analyzer.analyzeFile(file);
}
async function analyzeFileDetailed(file) {
    const analyzer = new FileAnalyzer();
    return analyzer.analyzeFileDetailed(file);
}

exports.FileAnalyzer = FileAnalyzer;
exports.analyzeFile = analyzeFile;
exports.analyzeFileDetailed = analyzeFileDetailed;
//# sourceMappingURL=index.cjs.map
