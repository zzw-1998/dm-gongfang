import ExcelJS from 'exceljs';
import {templateHeaders} from '../frontend/src/workflow-files.js';

const book=new ExcelJS.Workbook();
book.creator='DM 工坊';
book.created=book.modified=new Date('2000-01-01T00:00:00Z');
const sheet=book.addWorksheet('任务步骤');
sheet.columns=templateHeaders.map((header,i)=>({header,key:header,width:[22,38,20,24,48,15][i]}));
sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};
sheet.getRow(1).eachCell(c=>{c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF20685C'}};});
sheet.getColumn(3).numFmt='yyyy-mm-dd';sheet.getColumn(4).numFmt='yyyy-mm-dd hh:mm';
sheet.views=[{state:'frozen',ySplit:1}];
await book.xlsx.writeFile(process.argv[2]||new URL('../dist/task-steps.xlsx',import.meta.url));
