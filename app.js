require('dotenv').config();
const express = require('express');
const oracledb = require('oracledb');
const app = express();

const PORT = process.env.PORT || 1808;
function formatDateToOracleString(val) {
  if (!val) return null;
  // If value already a string of digits, return as-is
  if (typeof val === 'string' && /^\d{8,14}$/.test(val)) return val;
  // If Oracle returns a JS Date
  const d = (val instanceof Date) ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  const yyyy = d.getFullYear().toString().padStart(4,'0');
  const MM = (d.getMonth()+1).toString().padStart(2,'0');
  const dd = d.getDate().toString().padStart(2,'0');
  const hh = d.getHours().toString().padStart(2,'0');
  const mm = d.getMinutes().toString().padStart(2,'0');
  const ss = d.getSeconds().toString().padStart(2,'0');
  return `${yyyy}${MM}${dd}${hh}${mm}${ss}`;
}

async function initPool() {
  try {
    await oracledb.createPool({
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      connectString: process.env.DB_CONNECTSTRING,
      poolMin: 1,
      poolMax: 5,
      poolIncrement: 1
    });
    console.log('Oracle pool created');
  } catch (err) {
    console.error('Error creating Oracle pool', err);
    process.exit(1);
  }
}

// Main route
app.get('/api/HisTestServiceReq/GetByCode', async (req, res) => {
  const OriginalServiceReqCode = req.query.OriginalServiceReqCode || req.query.OriginalServiceReqCode?.trim();
  const isSpecimenQuery = req.query.isSpecimen;
  // Allow isSpecimen boolean or string 'true'/'false'
  const isSpecimenFilter = (typeof isSpecimenQuery !== 'undefined') ? (isSpecimenQuery === 'true' || isSpecimenQuery === '1') : null;

  if (!OriginalServiceReqCode) {
    return res.status(400).json({ Success: false, Message: 'Missing OriginalServiceReqCode query parameter' });
  }

  let connection;
  try {
    connection = await oracledb.getConnection();

    // SQL: main info. Adjust column names if schema differs.
    const sqlMain = `
      SELECT
        sr.tdl_patient_code,
        sr.tdl_patient_name,
        sr.TDL_PATIENT_GENDER_NAME AS gender_name,
        sr.tdl_patient_address,
        sr.barcode,
        sr.service_req_code AS original_service_req_code,
        sr.tdl_patient_dob,
        sr.create_time,
        sr.intruction_time AS instruction_time,
        sr.icd_code,
        sr.icd_name,
        sr.request_loginname,
        sr.request_username,
        rr.room_code AS request_room_code,
        rr.room_name AS request_room_name,
        rd.department_name AS request_department_name,
        rd.department_code AS request_department_code,
        pt.patient_type_name,
        pt.patient_type_code,
        tt.treatment_type_code,
        tt.treatment_type_name,
        sr.tdl_treatment_code,
        sr.assign_turn_code,
        er.room_name AS execute_room_name,
        er.room_code AS execute_room_code,
        ed.department_name AS execute_department_name,
        ed.department_code AS execute_department_code,
        sr.num_order,
        sr.tdl_patient_phone,
        sr.tdl_patient_cccd_number,
        sr.tdl_patient_national_name,
        sr.is_emergency,
        sr.assign_turn_code AS original_barcode,
        t.in_time,
        t.is_pause,
        
        sr.is_no_execute,
        ss.is_specimen,
        sr.id AS service_req_id
      FROM his_service_req sr
      LEFT JOIN his_sere_serv ss on ss.SERVICE_REQ_ID = sr.id
      LEFT JOIN v_his_room rr ON rr.id = sr.request_room_id
      LEFT JOIN his_department rd ON rd.id = sr.request_department_id
      LEFT JOIN his_gender g ON g.id = sr.tdl_patient_gender_id
      LEFT JOIN his_patient_type pt ON pt.id = sr.tdl_patient_type_id
      LEFT JOIN his_treatment_type tt ON tt.id = sr.tdl_treatment_type_id
      LEFT JOIN v_his_room er ON er.id = sr.execute_room_id
      LEFT JOIN his_department ed ON ed.id = sr.execute_department_id
      LEFT JOIN his_treatment t ON t.id = sr.treatment_id
      WHERE sr.service_req_code = :service_req_code
      ${isSpecimenFilter === null ? '' : ' AND ss.is_specimen = :is_specimen'}
      FETCH FIRST 1 ROWS ONLY
    `;

    const bindsMain = (isSpecimenFilter === null) ? { service_req_code: OriginalServiceReqCode } : { service_req_code: OriginalServiceReqCode, is_specimen: isSpecimenFilter ? 1 : 0 };

    const resultMain = await connection.execute(sqlMain, bindsMain, { outFormat: oracledb.OUT_FORMAT_OBJECT });

    if (!resultMain.rows || resultMain.rows.length === 0) {
      return res.json({ Data: null, Success: true, Message: 'No record found', Count: 0 });
    }

    const row = resultMain.rows[0];

    // Query service list (TestServiceTypeList)
    const sqlServices = `
      SELECT hs.service_code AS test_service_type_code,
             hs.service_name AS test_service_type_name,
             ss.is_specimen
      FROM his_sere_serv ss
      JOIN his_service hs ON hs.id = ss.service_id
      WHERE ss.service_req_id = :service_req_id
    `;
    const services = await connection.execute(sqlServices, { service_req_id: row.SERVICE_REQ_ID }, { outFormat: oracledb.OUT_FORMAT_OBJECT });

    // Map/transform data to desired JSON fields
    const data = {
      PatientCode: row.TDL_PATIENT_CODE ?? null,
      PatientName: row.TDL_PATIENT_NAME ?? null,
      Gender: row.GENDER_NAME ?? null,
      Address: row.TDL_PATIENT_ADDRESS ?? null,
      ServiceReqCode: row.BARCODE ?? null,
      OriginalServiceReqCode: row.ORIGINAL_SERVICE_REQ_CODE ?? null,
      DateOfBirth: formatDateToOracleString(row.TDL_PATIENT_DOB),
      CreateTime: formatDateToOracleString(row.CREATE_TIME),
      InstructionTime: formatDateToOracleString(row.INSTRUCTION_TIME),
      IcdCode: row.ICD_CODE ?? null,
      IcdName: row.ICD_NAME ?? null,
      RequestLoginName: row.REQUEST_LOGINNAME ?? null,
      RequestUserName: row.REQUEST_USERNAME ?? null,
      RequestRoomCode: row.REQUEST_ROOM_CODE ?? null,
      RequestRoomName: row.REQUEST_ROOM_NAME ?? null,
      RequestDepartmentName: row.REQUEST_DEPARTMENT_NAME ?? null,
      RequestDepartmentCode: row.REQUEST_DEPARTMENT_CODE ?? null,
      PatientTypeName: row.PATIENT_TYPE_NAME ?? null,
      PatientTypeCode: row.PATIENT_TYPE_CODE ?? null,
      TreatmentTypeCode: row.TREATMENT_TYPE_CODE ?? null,
      TreatmentTypeName: row.TREATMENT_TYPE_NAME ?? null,
      TreatmentCode: row.TDL_TREATMENT_CODE ?? null,
      TurnCode: row.ASSIGN_TURN_CODE ?? null,
      ExecuteRoomName: row.EXECUTE_ROOM_NAME ?? null,
      ExecuteRoomCode: row.EXECUTE_ROOM_CODE ?? null,
      ExecuteDepartmentName: row.EXECUTE_DEPARTMENT_NAME ?? null,
      ExecuteDepartmentCode: row.EXECUTE_DEPARTMENT_CODE ?? null,
      SamplingNumOrder: row.NUM_ORDER != null ? String(row.NUM_ORDER) : null,
      PhoneNumber: row.TDL_PATIENT_PHONE ?? null,
      CccdNumber: row.TDL_PATIENT_CCCD_NUMBER ?? null,
      NationalName: row.TDL_PATIENT_NATIONAL_NAME ?? null,
      Emergency: !!row.IS_EMERGENCY,
      OriginalBarcode: row.ORIGINAL_BARCODE ?? null,
      InTime: formatDateToOracleString(row.IN_TIME),
      IsTreatmentFinish: (typeof row.IS_PAUSE !== 'undefined') ? Boolean(row.IS_PAUSE) : null,
      AllowUpdateResult: !!row.ALLOW_UPDATE_RESULT,
      TestServiceTypeList: (services.rows || []).map(r => ({
        TestServiceTypeCode: r.TEST_SERVICE_TYPE_CODE,
        TestServiceTypeName: r.TEST_SERVICE_TYPE_NAME
      })),
      IsSpecimen: !!row.IS_SPECIMEN,
      ConfirmNoExcute: !!row.IS_NO_EXECUTE
    };

    // Response
    return res.json({
      Data: data,
      Success: true,
      Count: 1
    });

  } catch (err) {
    console.error('Error in /GetByCode', err);
    return res.status(500).json({ Success: false, Message: err.message });
  } finally {
    if (connection) {
      try { await connection.close(); } catch (e) { /* ignore */ }
    }
  }
});

app.listen(PORT, async () => {
  await initPool();
  console.log(`Server listening on port ${PORT}`);
});