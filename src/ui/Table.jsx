import { useId } from 'react'
import './Table.css'

export default function Table({ caption, columns, rows, rowKey }) {
  const captionId = useId()
  return (
    <div className="ui-table-scroll" role="region" aria-labelledby={captionId} tabIndex={0}>
      <table className={columns.length > 2 ? 'ui-table ui-table--detailed' : 'ui-table'}>
        <caption id={captionId} className="ui-table__caption">{caption}</caption>
        <thead className="ui-table__head">
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey ? rowKey(row) : row[columns[0].key]} className="ui-table__row">
              {columns.map((column, index) =>
                index === 0 ? (
                  <th key={column.key} scope="row" data-label={column.label}>
                    {row[column.key]}
                  </th>
                ) : (
                  <td key={column.key} data-label={column.label} data-compact={column.compact}>
                    {row[column.key]}
                  </td>
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
